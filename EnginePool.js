'use strict';

/**
 * EnginePool — pre-spawns N StockfishEngine instances and lends them out
 * on demand, returning them when a task completes.
 *
 * This supports thousands of concurrent games:
 *  - Computer games borrow an engine instance for ~100–3000 ms per move
 *  - Analysis requests use a shared "analysis" sub-pool
 *  - If pool is exhausted, requests queue with a timeout
 *
 * Architecture:
 *   ┌─────────────────────────────────────┐
 *   │   EnginePool (singleton)            │
 *   │   ┌───────┐  ┌───────┐  ┌───────┐  │
 *   │   │ SF #0 │  │ SF #1 │  │ SF #2 │  │  ← pool workers
 *   │   └───────┘  └───────┘  └───────┘  │
 *   │   waitQueue: [resolver, ...]        │
 *   └─────────────────────────────────────┘
 */

const { StockfishEngine } = require('./StockfishEngine');
const logger = require('../utils/logger');

const POOL_SIZE       = parseInt(process.env.ENGINE_POOL_SIZE  || '4',  10);
const QUEUE_TIMEOUT   = parseInt(process.env.ENGINE_QUEUE_TIMEOUT || '20000', 10);   // ms
const ACQUIRE_TIMEOUT = parseInt(process.env.ENGINE_ACQUIRE_TIMEOUT || '25000', 10); // ms

class EnginePool {
  constructor() {
    this._engines   = [];        // all engine instances
    this._available = [];        // idle engines (stack)
    this._waiting   = [];        // [{resolve, reject, timer}]
    this._started   = false;
  }

  // ── Initialisation ────────────────────────────────────────────────────────

  async start() {
    if (this._started) return;
    this._started = true;

    logger.info(`[EnginePool] Spawning ${POOL_SIZE} Stockfish worker(s)…`);

    const results = await Promise.allSettled(
      Array.from({ length: POOL_SIZE }, (_, i) => this._spawnOne(i))
    );

    const ok = results.filter(r => r.status === 'fulfilled').length;
    logger.info(`[EnginePool] ${ok}/${POOL_SIZE} engine(s) ready`);

    if (ok === 0) {
      logger.warn('[EnginePool] No engines available — computer play & analysis will be disabled');
    }
  }

  async _spawnOne(id) {
    const eng = new StockfishEngine(id);

    eng.on('disabled', (disabledId) => {
      this._engines  = this._engines.filter(e => e.id !== disabledId);
      this._available = this._available.filter(e => e.id !== disabledId);
    });

    eng.on('restarted', () => {
      // Make the restarted engine available again
      if (!this._available.includes(eng)) {
        this._release(eng);
      }
    });

    await eng.start();
    this._engines.push(eng);
    this._available.push(eng);
    return eng;
  }

  // ── Acquire / release ─────────────────────────────────────────────────────

  /**
   * Borrow an idle engine.  If none are free, wait up to ACQUIRE_TIMEOUT ms.
   * Always call release() when done, even on error.
   *
   * @returns {Promise<StockfishEngine>}
   */
  acquire() {
    if (this._available.length > 0) {
      return Promise.resolve(this._available.pop());
    }

    // None free — join the wait queue
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._waiting = this._waiting.filter(w => w.resolve !== resolve);
        reject(new Error('[EnginePool] Acquire timeout — all engines busy'));
      }, ACQUIRE_TIMEOUT);

      this._waiting.push({ resolve, reject, timer });
    });
  }

  /**
   * Return a borrowed engine to the pool.
   * @param {StockfishEngine} eng
   */
  _release(eng) {
    eng.busy = false;

    if (this._waiting.length > 0) {
      // Wake a waiting caller immediately
      const { resolve, timer } = this._waiting.shift();
      clearTimeout(timer);
      resolve(eng);
    } else {
      this._available.push(eng);
    }
  }

  // ── Convenience wrappers ──────────────────────────────────────────────────

  /**
   * Get the best computer move for a position.
   *
   * @param {string} fen
   * @param {string} difficulty
   * @param {string[]} moves  - UCI moves played so far (for threefold detection)
   * @returns {Promise<{bestmove, ponder, score, depth, pv}>}
   */
  async bestMove(fen, difficulty = 'intermediate', moves = []) {
    const eng = await this.acquire();
    try {
      const result = await eng.bestMove(fen, difficulty, moves);
      return result;
    } finally {
      this._release(eng);
    }
  }

  /**
   * Full multi-PV analysis for the analysis board.
   *
   * @param {string} fen
   * @param {number} depth
   * @param {number} multiPV
   * @returns {Promise<{bestmove, score, lines}>}
   */
  async analyze(fen, depth = 18, multiPV = 3) {
    const eng = await this.acquire();
    try {
      const result = await eng.analyze(fen, depth, multiPV);
      return result;
    } finally {
      this._release(eng);
    }
  }

  // ── Info ──────────────────────────────────────────────────────────────────

  get isAvailable() {
    return this._engines.length > 0;
  }

  get stats() {
    return {
      total:     this._engines.length,
      idle:      this._available.length,
      busy:      this._engines.filter(e => e.busy).length,
      queued:    this._waiting.length,
    };
  }

  shutdown() {
    this._engines.forEach(e => e.quit());
    this._engines   = [];
    this._available = [];
    this._started   = false;
  }
}

// Singleton
const pool = new EnginePool();
module.exports = pool;
