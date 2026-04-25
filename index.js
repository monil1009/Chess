const { Chess } = require('chess.js');
const jwt = require('jsonwebtoken');
const { query } = require('../config/database');
const { cache, matchmaking } = require('../config/redis');
const { v4: uuidv4 } = require('uuid');
const logger = require('../utils/logger');
const pool   = require('../engine/EnginePool');
const { COMPUTER_PLAYER_ID } = require('../controllers/computerController');

const activeGames = new Map(); // gameId -> game state
const userSockets = new Map(); // userId -> socketId
const socketUsers = new Map(); // socketId -> userId

const initializeSocket = (io) => {
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token || socket.handshake.headers?.authorization?.replace('Bearer ', '');
      if (token) {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const result = await query('SELECT id, username, rating_rapid, rating_blitz, rating_bullet FROM users WHERE id = $1', [decoded.userId]);
        if (result.rows.length) {
          socket.user = result.rows[0];
        }
      }
    } catch {}
    next();
  });

  io.on('connection', (socket) => {
    logger.info(`Socket connected: ${socket.id} (${socket.user?.username || 'guest'})`);

    if (socket.user) {
      userSockets.set(socket.user.id, socket.id);
      socketUsers.set(socket.id, socket.user.id);
    }

    // =================== MATCHMAKING ===================
    socket.on('seek:create', async ({ timeControl }) => {
      if (!socket.user) return socket.emit('error', { message: 'Login required' });
      
      const rating = getRatingForTimeControl(socket.user, timeControl);
      
      // Try to find immediate match
      const opponent = await matchmaking.findMatch(socket.user.id, timeControl, rating);
      
      if (opponent) {
        await matchmaking.removeFromQueue(opponent.userId, timeControl);
        await createLiveGame(io, socket, opponent, timeControl);
      } else {
        await matchmaking.addToQueue(socket.user.id, timeControl, rating);
        socket.emit('seek:waiting', { timeControl, rating });
        
        // Set seek timeout
        const seekTimeout = setTimeout(async () => {
          await matchmaking.removeFromQueue(socket.user.id, timeControl);
          socket.emit('seek:cancelled', { reason: 'timeout' });
        }, 60000);
        
        socket.seekTimeout = seekTimeout;
      }
    });

    socket.on('seek:cancel', async ({ timeControl }) => {
      if (!socket.user) return;
      if (socket.seekTimeout) clearTimeout(socket.seekTimeout);
      await matchmaking.removeFromQueue(socket.user.id, timeControl);
      socket.emit('seek:cancelled', { reason: 'manual' });
    });

    // =================== GAME EVENTS ===================
    socket.on('game:join', async ({ gameId }) => {
      const game = await getOrLoadGame(gameId);
      if (!game) return socket.emit('error', { message: 'Game not found' });
      
      socket.join(`game:${gameId}`);
      
      const isPlayer = socket.user && (
        game.white_player_id === socket.user.id || 
        game.black_player_id === socket.user.id
      );
      
      if (isPlayer && game.status === 'waiting') {
        game.connectedPlayers = (game.connectedPlayers || 0) + 1;
        activeGames.set(gameId, game);
        
        if (game.connectedPlayers >= 2 || game.status === 'active') {
          game.status = 'active';
          game.startTime = Date.now();
          await query("UPDATE games SET status = 'active', started_at = NOW() WHERE id = $1", [gameId]);
          io.to(`game:${gameId}`).emit('game:start', formatGameState(game));
        }
      } else {
        socket.emit('game:state', formatGameState(game));
      }
    });

    socket.on('game:move', async ({ gameId, move, timeRemaining }) => {
      const game = activeGames.get(gameId);
      if (!game) return socket.emit('error', { message: 'Game not found' });

      if (game.status !== 'active') {
        return socket.emit('error', { message: 'Game is not active' });
      }

      // Verify it's this player's turn
      const chess = new Chess(game.fen);
      const currentTurn = chess.turn();
      const isWhite = game.white_player_id === socket.user?.id;
      const isBlack = game.black_player_id === socket.user?.id;
      
      if ((currentTurn === 'w' && !isWhite) || (currentTurn === 'b' && !isBlack)) {
        return socket.emit('error', { message: 'Not your turn' });
      }

      try {
        const result = chess.move(move);
        if (!result) return socket.emit('error', { message: 'Illegal move' });

        // Update clocks
        if (currentTurn === 'w') {
          game.white_time_remaining = timeRemaining;
          game.black_time_remaining += game.increment * 1000;
        } else {
          game.black_time_remaining = timeRemaining;
          game.white_time_remaining += game.increment * 1000;
        }

        game.fen = chess.fen();
        game.move_count = (game.move_count || 0) + 1;
        game.last_move = result;
        game.last_move_time = Date.now();

        // Store move
        const moveNumber = Math.ceil(game.move_count / 2);
        await query(`
          INSERT INTO moves (game_id, move_number, color, san, uci, fen_after, time_spent, created_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
        `, [gameId, game.move_count, currentTurn, result.san, result.from + result.to + (result.promotion || ''), 
            game.fen, game.increment]);

        // Check game over
        let gameOver = false;
        let gameResult = null;
        
        if (chess.isCheckmate()) {
          gameResult = currentTurn === 'w' ? 'white' : 'black';
          gameOver = true;
        } else if (chess.isDraw()) {
          gameResult = 'draw';
          gameOver = true;
        } else if (chess.isStalemate()) {
          gameResult = 'draw';
          gameOver = true;
        }

        if (gameOver) {
          await endGame(io, game, gameId, gameResult, 'checkmate');
        } else {
          activeGames.set(gameId, game);
          io.to(`game:${gameId}`).emit('game:move', {
            move: result,
            fen: game.fen,
            white_time: game.white_time_remaining,
            black_time: game.black_time_remaining,
            move_count: game.move_count
          });

          // ── Computer response ──────────────────────────────────────────
          const isComputerGame =
            game.white_player_id === COMPUTER_PLAYER_ID ||
            game.black_player_id === COMPUTER_PLAYER_ID;

          if (isComputerGame && pool.isAvailable) {
            // Fire and forget — don't block the player's response
            _makeComputerMove(io, game, gameId).catch(err =>
              logger.warn(`[Socket] Computer move error for ${gameId}: ${err.message}`)
            );
          }
        }
      } catch (error) {
        socket.emit('error', { message: 'Invalid move' });
      }
    });

    socket.on('game:resign', async ({ gameId }) => {
      const game = activeGames.get(gameId);
      if (!game || !socket.user) return;
      
      const isWhite = game.white_player_id === socket.user.id;
      const result = isWhite ? 'black' : 'white';
      await endGame(io, game, gameId, result, 'resignation');
    });

    socket.on('game:draw:offer', async ({ gameId }) => {
      if (!socket.user) return;
      const game = activeGames.get(gameId);
      if (!game) return;
      
      const opponentId = game.white_player_id === socket.user.id ? game.black_player_id : game.white_player_id;
      const opponentSocketId = userSockets.get(opponentId);
      
      if (opponentSocketId) {
        io.to(opponentSocketId).emit('game:draw:offer', { from: socket.user.username, gameId });
      }
    });

    socket.on('game:draw:accept', async ({ gameId }) => {
      const game = activeGames.get(gameId);
      if (!game) return;
      await endGame(io, game, gameId, 'draw', 'agreement');
    });

    socket.on('game:draw:decline', async ({ gameId }) => {
      io.to(`game:${gameId}`).emit('game:draw:declined');
    });

    socket.on('game:takeback:request', ({ gameId }) => {
      io.to(`game:${gameId}`).emit('game:takeback:request', { from: socket.user?.username });
    });

    socket.on('game:takeback:accept', async ({ gameId }) => {
      const game = activeGames.get(gameId);
      if (!game || game.move_count < 1) return;
      
      // Remove last move from DB
      await query('DELETE FROM moves WHERE game_id = $1 AND move_number = $2', [gameId, game.move_count]);
      
      // Reload FEN from previous position
      const prevMoves = await query(
        'SELECT fen_after FROM moves WHERE game_id = $1 ORDER BY move_number DESC LIMIT 1',
        [gameId]
      );
      
      game.fen = prevMoves.rows.length ? prevMoves.rows[0].fen_after : new Chess().fen();
      game.move_count--;
      activeGames.set(gameId, game);
      
      io.to(`game:${gameId}`).emit('game:takeback:done', { fen: game.fen });
    });

    // =================== CHAT ===================
    socket.on('game:chat', ({ gameId, message }) => {
      if (!socket.user || !message || message.length > 200) return;
      io.to(`game:${gameId}`).emit('game:chat', {
        username: socket.user.username,
        message: message.substring(0, 200),
        timestamp: Date.now()
      });
    });

    socket.on('time:out', async ({ gameId, color }) => {
      const game = activeGames.get(gameId);
      if (!game) return;
      const result = color === 'white' ? 'black' : 'white';
      await endGame(io, game, gameId, result, 'timeout');
    });

    // =================== SPECTATORS ===================
    socket.on('spectate:join', async ({ gameId }) => {
      socket.join(`spectate:${gameId}`);
      const game = activeGames.get(gameId);
      if (game) socket.emit('game:state', formatGameState(game));
    });

    socket.on('disconnect', async () => {
      logger.info(`Socket disconnected: ${socket.id}`);
      if (socket.user) {
        userSockets.delete(socket.user.id);
        if (socket.seekTimeout) clearTimeout(socket.seekTimeout);
      }
      socketUsers.delete(socket.id);
    });
  });

  // Check for abandoned games every 30 seconds
  setInterval(async () => {
    const now = Date.now();
    for (const [gameId, game] of activeGames.entries()) {
      if (game.status === 'active' && game.last_move_time && now - game.last_move_time > 10 * 60 * 1000) {
        // Abandon game after 10 minutes of inactivity
        await endGame(io, game, gameId, 'draw', 'abandonment');
      }
    }
  }, 30000);
};

const getRatingForTimeControl = (user, tc) => {
  if (tc.includes('bullet')) return user.rating_bullet;
  if (tc.includes('blitz')) return user.rating_blitz;
  return user.rating_rapid;
};

const createLiveGame = async (io, socket, opponent, timeControl) => {
  try {
    const gameId = uuidv4();
    const chess = new Chess();
    
    const tcMap = {
      'bullet_1': { initial: 60000, increment: 0 },
      'bullet_2': { initial: 120000, increment: 1000 },
      'blitz_3': { initial: 180000, increment: 0 },
      'blitz_5': { initial: 300000, increment: 0 },
      'rapid_10': { initial: 600000, increment: 0 },
      'rapid_15_10': { initial: 900000, increment: 10000 },
    };
    
    const tc = tcMap[timeControl] || tcMap['blitz_5'];
    const isWhite = Math.random() > 0.5;
    
    const whiteId = isWhite ? socket.user.id : opponent.userId;
    const blackId = isWhite ? opponent.userId : socket.user.id;

    await query(`
      INSERT INTO games (id, white_player_id, black_player_id, time_control, initial_time, increment,
        status, fen, move_count, white_time_remaining, black_time_remaining, created_at, started_at)
      VALUES ($1,$2,$3,$4,$5,$6,'active',$7,0,$5,$5,NOW(),NOW())
    `, [gameId, whiteId, blackId, timeControl, tc.initial / 1000, tc.increment / 1000, chess.fen()]);

    const game = {
      id: gameId,
      white_player_id: whiteId,
      black_player_id: blackId,
      fen: chess.fen(),
      status: 'active',
      time_control: timeControl,
      initial_time: tc.initial,
      increment: tc.increment,
      white_time_remaining: tc.initial,
      black_time_remaining: tc.initial,
      move_count: 0,
      startTime: Date.now()
    };

    activeGames.set(gameId, game);

    // Get player details
    const players = await query('SELECT id, username, rating_rapid, rating_blitz, rating_bullet, avatar FROM users WHERE id = ANY($1)', [[whiteId, blackId]]);
    const playerMap = {};
    players.rows.forEach(p => playerMap[p.id] = p);

    const gameData = {
      ...game,
      white_player: playerMap[whiteId],
      black_player: playerMap[blackId]
    };

    // Notify both players
    const opponentSocketId = userSockets.get(opponent.userId);
    
    socket.join(`game:${gameId}`);
    socket.emit('game:matched', gameData);
    
    if (opponentSocketId) {
      io.sockets.sockets.get(opponentSocketId)?.join(`game:${gameId}`);
      io.to(opponentSocketId).emit('game:matched', gameData);
    }
  } catch (error) {
    logger.error('Create live game error:', error);
  }
};

const endGame = async (io, game, gameId, result, reason) => {
  try {
    game.status = 'completed';
    game.result = result;
    
    // Build PGN
    const movesResult = await query('SELECT san FROM moves WHERE game_id = $1 ORDER BY move_number', [gameId]);
    const pgn = movesResult.rows.map((m, i) => {
      const moveNum = Math.ceil((i + 1) / 2);
      return (i % 2 === 0 ? `${moveNum}. ` : '') + m.san;
    }).join(' ');

    await query(`
      UPDATE games SET status = 'completed', result = $1, end_reason = $2, pgn = $3, ended_at = NOW()
      WHERE id = $4
    `, [result, reason, pgn, gameId]);

    // Update ratings
    if (result !== 'draw') {
      await updateRatings(game, result);
    }

    activeGames.delete(gameId);
    
    io.to(`game:${gameId}`).emit('game:over', { result, reason, pgn });
  } catch (error) {
    logger.error('End game error:', error);
  }
};

const updateRatings = async (game, result) => {
  try {
    const [whiteResult, blackResult] = await Promise.all([
      query('SELECT id, rating_rapid, rating_blitz, rating_bullet FROM users WHERE id = $1', [game.white_player_id]),
      query('SELECT id, rating_rapid, rating_blitz, rating_bullet FROM users WHERE id = $1', [game.black_player_id])
    ]);

    if (!whiteResult.rows.length || !blackResult.rows.length) return;

    const white = whiteResult.rows[0];
    const black = blackResult.rows[0];
    
    const getRating = (user) => {
      if (game.time_control?.includes('bullet')) return user.rating_bullet;
      if (game.time_control?.includes('blitz')) return user.rating_blitz;
      return user.rating_rapid;
    };

    const wRating = getRating(white);
    const bRating = getRating(black);
    
    const K = 32;
    const expectedW = 1 / (1 + Math.pow(10, (bRating - wRating) / 400));
    const actualW = result === 'white' ? 1 : (result === 'draw' ? 0.5 : 0);
    
    const newWRating = Math.round(wRating + K * (actualW - expectedW));
    const newBRating = Math.round(bRating + K * ((1 - actualW) - (1 - expectedW)));

    const ratingCol = game.time_control?.includes('bullet') ? 'rating_bullet' : 
                     game.time_control?.includes('blitz') ? 'rating_blitz' : 'rating_rapid';
    const tcType = game.time_control?.includes('bullet') ? 'bullet' : 
                  game.time_control?.includes('blitz') ? 'blitz' : 'rapid';

    await query(`UPDATE users SET ${ratingCol} = $1 WHERE id = $2`, [newWRating, white.id]);
    await query(`UPDATE users SET ${ratingCol} = $1 WHERE id = $2`, [newBRating, black.id]);

    // Store rating history
    await query(`
      INSERT INTO rating_history (user_id, rating_before, rating_after, game_id, time_control_type, created_at)
      VALUES ($1,$2,$3,$4,$5,NOW()), ($6,$7,$8,$4,$5,NOW())
    `, [white.id, wRating, newWRating, game.id, tcType, black.id, bRating, newBRating]);
  } catch (error) {
    logger.error('Update ratings error:', error);
  }
};

const getOrLoadGame = async (gameId) => {
  if (activeGames.has(gameId)) return activeGames.get(gameId);
  
  try {
    const result = await query('SELECT * FROM games WHERE id = $1', [gameId]);
    if (!result.rows.length) return null;
    
    const game = result.rows[0];
    if (game.status === 'active' || game.status === 'waiting') {
      activeGames.set(gameId, game);
    }
    return game;
  } catch { return null; }
};

const formatGameState = (game) => ({
  id: game.id,
  fen: game.fen,
  status: game.status,
  result: game.result,
  white_player_id: game.white_player_id,
  black_player_id: game.black_player_id,
  white_time_remaining: game.white_time_remaining,
  black_time_remaining: game.black_time_remaining,
  move_count: game.move_count,
  time_control: game.time_control
});

// ── Computer move helper (used when a computer game is played via WebSocket) ──
const _makeComputerMove = async (io, game, gameId) => {
  // Small delay so the human's move animation finishes first
  await new Promise(r => setTimeout(r, 300));

  const meta = await cache.get(`computer_game:${gameId}`);
  const difficulty = meta?.difficulty || 'intermediate';

  const chess = new Chess(game.fen);
  if (chess.isGameOver()) return;

  // Verify it's actually the computer's turn
  const computerIsWhite = game.white_player_id === COMPUTER_PLAYER_ID;
  const computerTurn = computerIsWhite ? 'w' : 'b';
  if (chess.turn() !== computerTurn) return;

  try {
    const engineResult = await pool.bestMove(game.fen, difficulty, meta?.moves || []);
    if (!engineResult?.bestmove) return;

    const uci  = engineResult.bestmove;
    const move = chess.move({
      from: uci.slice(0, 2),
      to:   uci.slice(2, 4),
      promotion: uci[4] || undefined,
    });
    if (!move) return;

    game.fen        = chess.fen();
    game.move_count = (game.move_count || 0) + 1;
    game.last_move  = move;
    game.last_move_time = Date.now();

    await query(
      `INSERT INTO moves (game_id, move_number, color, san, uci, fen_after, time_spent, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,0,NOW())`,
      [gameId, game.move_count, move.color, move.san, uci, chess.fen()]
    );

    // Update move list in Redis meta
    if (meta) {
      meta.moves = (meta.moves || []).concat(uci);
      await cache.set(`computer_game:${gameId}`, meta, 60 * 60 * 24 * 7);
    }

    // Check game over
    let gameOver  = false;
    let gameResult = null;
    if (chess.isCheckmate()) { gameResult = chess.turn() === 'w' ? 'black' : 'white'; gameOver = true; }
    else if (chess.isDraw()) { gameResult = 'draw'; gameOver = true; }

    activeGames.set(gameId, game);

    // Broadcast computer move
    io.to(`game:${gameId}`).emit('game:computer:move', {
      move,
      uci,
      fen:        game.fen,
      white_time: game.white_time_remaining,
      black_time: game.black_time_remaining,
      move_count: game.move_count,
      score:      engineResult.score,
    });

    if (gameOver) {
      await endGame(io, game, gameId, gameResult, 'checkmate');
    }
  } catch (err) {
    logger.error(`[Computer] _makeComputerMove failed for ${gameId}: ${err.message}`);
  }
};

module.exports = { initializeSocket, activeGames, userSockets };
