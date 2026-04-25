'use strict';

/**
 * StockfishEngine — wraps a single Stockfish process via UCI protocol.
 *
 * Design goals:
 *  - One process per instance; EnginePool manages multiple instances.
 *  - All communication serialised through a pending-request queue so
 *    concurrent callers never interleave UCI commands.
 *  - Auto-restarts the process on unexpected exit (up to MAX_RESTARTS).
 *  - No external deps beyond Node built-ins and our logger.
 */

const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const logger = require('../utils/logger');

// ── Difficulty presets ─────────────────────────────────────────────────────
const DIFFICULTY = {
  beginner:     { depth: 3,  skillLevel: 2,  contempt: 0,  moveTime: 100  },
  easy:         { depth: 5,  skillLevel: 6,  contempt: 0,  moveTime: 250  },
  intermediate: { depth: 8,  skillLevel: 12, contempt: 10, moveTime: 500  },
  hard:         { depth: 12, skillLevel: 16, contempt: 20, moveTime: 1000 },
  expert:       { depth: 16, skillLevel: 18, contempt: 24, moveTime: 2000 },
  master:       { depth: 20, skillLevel: 20, contempt: 30, moveTime: 3000 },
};

const STOCKFISH_PATH = process.env.STOCKFISH_PATH || '/usr/local/bin/stockfish';
const MAX_RESTARTS   = 5;
const INIT_TIMEOUT   = 8000;   // ms to wait for "uciok"
const MOVE_TIMEOUT   = 15000;  // hard cap per bestmove request

class StockfishEngine extends EventEmitter {
  constructor(id = 0) {
    super();
    this.id          = id;
    this.process     = null;
    this.ready       = false;
    this.busy        = false;
    this.restarts    = 0;
    this._buffer     = '';
    this._pending    = null;   // { resolve, reject, timer }
    this._initResolve = null;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  /** Spawn the engine process and wait for "uciok". */
  start() {
    return new Promise((resolve, reject) => {
      try {
        this.process = spawn(STOCKFISH_PATH, [], {
          stdio: ['pipe', 'pipe', 'ignore'],
        });
      } catch (err) {
        return reject(new Error(`Cannot spawn Stockfish at "${STOCKFISH_PATH}": ${err.message}`));
      }

      this.process.stdout.on('data', (chunk) => this._onData(chunk));

      this.process.on('error', (err) => {
        logger.error(`[SF-${this.id}] Process error: ${err.message}`);
        this._rejectPending(`Engine process error: ${err.message}`);
        this.ready = false;
        this.busy  = false;
      });

      this.process.on('exit', (code, signal) => {
        logger.warn(`[SF-${this.id}] Exited (code=${code}, signal=${signal})`);
        this._rejectPending('Engine process exited unexpectedly');
        this.ready = false;
        this.busy  = false;
        this._maybeRestart();
      });

      const timeout = setTimeout(() => {
        if (!this.ready) reject(new Error(`[SF-${this.id}] Timeout waiting for uciok`));
      }, INIT_TIMEOUT);

      this._initResolve = () => {
        clearTimeout(timeout);
        resolve(true);
      };

      this._send('uci');
    });
  }

  /** Gracefully quit the engine. */
  quit() {
    if (this.process) {
      try { this._send('quit'); } catch {}
      setTimeout(() => { try { this.process.kill('SIGTERM'); } catch {} }, 500);
    }
    this.ready = false;
    this.busy  = false;
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * Ask the engine for the best move from a given FEN.
   *
   * @param {string} fen        - FEN string of current position
   * @param {string} difficulty - key from DIFFICULTY map (default 'intermediate')
   * @param {string[]} [moves]  - optional UCI move list played so far
   * @returns {Promise<{bestmove, ponder, score, depth, pv}>}
   */
  bestMove(fen, difficulty = 'intermediate', moves = []) {
    if (!this.ready) return Promise.reject(new Error('Engine not ready'));
    if (this.busy)   return Promise.reject(new Error('Engine is busy'));

    const cfg = DIFFICULTY[difficulty] || DIFFICULTY.intermediate;

    return new Promise((resolve, reject) => {
      this.busy = true;

      const timer = setTimeout(() => {
        this._send('stop');
        this._clearPending();
        this.busy = false;
        reject(new Error(`[SF-${this.id}] bestmove timeout after ${MOVE_TIMEOUT}ms`));
      }, MOVE_TIMEOUT);

      this._pending = {
        resolve: (result) => {
          this._clearPending();
          this.busy = false;
          resolve(result);
        },
        reject: (err) => {
          this._clearPending();
          this.busy = false;
          reject(err);
        },
        timer,
        infoLines: [],
        latestScore: null,
        latestDepth: 0,
        latestPv: [],
      };

      // Configure Stockfish skill level (0-20)
      this._send(`setoption name Skill Level value ${cfg.skillLevel}`);
      this._send('setoption name MultiPV value 1');

      // Set position
      const posCmd = moves.length
        ? `position fen ${fen} moves ${moves.join(' ')}`
        : `position fen ${fen}`;
      this._send(posCmd);

      // Search command — use depth (deterministic) for computer play
      this._send(`go depth ${cfg.depth} movetime ${cfg.moveTime}`);
    });
  }

  /**
   * Full analysis — returns top multiPV lines for a given FEN.
   * Used by the analysis board; NOT the computer player.
   *
   * @param {string} fen
   * @param {number} depth     - search depth (default 18)
   * @param {number} multiPV   - number of top lines (default 3)
   * @returns {Promise<{bestmove, score, lines}>}
   */
  analyze(fen, depth = 18, multiPV = 3) {
    if (!this.ready) return Promise.reject(new Error('Engine not ready'));
    if (this.busy)   return Promise.reject(new Error('Engine is busy'));

    return new Promise((resolve, reject) => {
      this.busy = true;

      const timer = setTimeout(() => {
        this._send('stop');
        this._clearPending();
        this.busy = false;
        reject(new Error(`[SF-${this.id}] analyze timeout`));
      }, MOVE_TIMEOUT);

      this._pending = {
        resolve: (result) => {
          this._clearPending();
          this.busy = false;
          resolve(result);
        },
        reject: (err) => {
          this._clearPending();
          this.busy = false;
          reject(err);
        },
        timer,
        infoLines: [],
        latestScore: null,
        latestDepth: 0,
        latestPv: [],
      };

      this._send('setoption name Skill Level value 20');
      this._send(`setoption name MultiPV value ${multiPV}`);
      this._send(`position fen ${fen}`);
      this._send(`go depth ${depth}`);
    });
  }

  // ── Internal ──────────────────────────────────────────────────────────────

  _send(cmd) {
    if (this.process && this.process.stdin.writable) {
      this.process.stdin.write(cmd + '\n');
    }
  }

  _onData(chunk) {
    this._buffer += chunk.toString();
    const lines = this._buffer.split('\n');
    this._buffer = lines.pop();           // keep incomplete last line
    lines.forEach(l => this._handleLine(l.trim()));
  }

  _handleLine(line) {
    if (!line) return;

    // ── Initialisation handshake ──────────────────────────────────────────
    if (line === 'uciok') {
      this._send('setoption name Threads value 2');
      this._send('setoption name Hash value 128');
      this._send('isready');
      return;
    }

    if (line === 'readyok') {
      this.ready = true;
      if (this._initResolve) {
        this._initResolve();
        this._initResolve = null;
      }
      return;
    }

    // ── Analysis info lines ───────────────────────────────────────────────
    if (line.startsWith('info') && this._pending) {
      const scoreMatch = line.match(/score (cp|mate) (-?\d+)/);
      const pvMatch    = line.match(/ pv (.+)/);
      const depthMatch = line.match(/depth (\d+)/);
      const mpvMatch   = line.match(/multipv (\d+)/);

      if (scoreMatch && pvMatch) {
        const entry = {
          multipv:   mpvMatch   ? parseInt(mpvMatch[1])   : 1,
          depth:     depthMatch ? parseInt(depthMatch[1]) : 0,
          scoreType: scoreMatch[1],
          score:     parseInt(scoreMatch[2]),
          pv:        pvMatch[1].trim().split(' ').slice(0, 12),
        };
        this._pending.infoLines[entry.multipv - 1] = entry;
        if (entry.multipv === 1) {
          this._pending.latestScore = entry;
          this._pending.latestDepth = entry.depth;
          this._pending.latestPv    = entry.pv;
        }
      }
      return;
    }

    // ── Best move returned ────────────────────────────────────────────────
    if (line.startsWith('bestmove') && this._pending) {
      const parts  = line.split(' ');
      const result = {
        bestmove: parts[1] && parts[1] !== '(none)' ? parts[1] : null,
        ponder:   parts[2] === 'ponder' ? parts[3] : null,
        score:    this._pending.latestScore,
        depth:    this._pending.latestDepth,
        pv:       this._pending.latestPv,
        lines:    this._pending.infoLines.filter(Boolean),
      };
      this._pending.resolve(result);
    }
  }

  _rejectPending(msg) {
    if (this._pending) {
      this._pending.reject(new Error(msg));
    }
  }

  _clearPending() {
    if (this._pending) {
      clearTimeout(this._pending.timer);
      this._pending = null;
    }
  }

  _maybeRestart() {
    if (this.restarts >= MAX_RESTARTS) {
      logger.error(`[SF-${this.id}] Max restarts (${MAX_RESTARTS}) exceeded. Engine disabled.`);
      this.emit('disabled', this.id);
      return;
    }
    this.restarts++;
    const delay = Math.min(1000 * this.restarts, 10000);
    logger.warn(`[SF-${this.id}] Restarting in ${delay}ms (attempt ${this.restarts}/${MAX_RESTARTS})`);
    setTimeout(() => {
      this.start()
        .then(() => {
          logger.info(`[SF-${this.id}] Restarted successfully`);
          this.emit('restarted', this.id);
        })
        .catch(err => {
          logger.error(`[SF-${this.id}] Restart failed: ${err.message}`);
        });
    }, delay);
  }
}

module.exports = { StockfishEngine, DIFFICULTY };
