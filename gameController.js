const { Chess } = require('chess.js');
const { v4: uuidv4 } = require('uuid');
const { query, getClient } = require('../config/database');
const { cache, matchmaking } = require('../config/redis');
const logger = require('../utils/logger');

const TIME_CONTROLS = {
  bullet_1: { initial: 60, increment: 0, name: 'Bullet' },
  bullet_2: { initial: 120, increment: 1, name: 'Bullet' },
  blitz_3: { initial: 180, increment: 0, name: 'Blitz' },
  blitz_3_2: { initial: 180, increment: 2, name: 'Blitz' },
  blitz_5: { initial: 300, increment: 0, name: 'Blitz' },
  blitz_5_3: { initial: 300, increment: 3, name: 'Blitz' },
  rapid_10: { initial: 600, increment: 0, name: 'Rapid' },
  rapid_10_5: { initial: 600, increment: 5, name: 'Rapid' },
  rapid_15_10: { initial: 900, increment: 10, name: 'Rapid' },
  classical_30: { initial: 1800, increment: 0, name: 'Classical' },
};

const createGame = async (req, res) => {
  try {
    const { timeControl, color, opponentId } = req.body;
    const tc = TIME_CONTROLS[timeControl] || TIME_CONTROLS.blitz_5;
    
    const chess = new Chess();
    const gameId = uuidv4();

    let whiteId, blackId;
    if (color === 'white') {
      whiteId = req.user.id;
      blackId = opponentId;
    } else if (color === 'black') {
      whiteId = opponentId;
      blackId = req.user.id;
    } else {
      // Random
      if (Math.random() > 0.5) {
        whiteId = req.user.id;
        blackId = opponentId;
      } else {
        whiteId = opponentId;
        blackId = req.user.id;
      }
    }

    const result = await query(`
      INSERT INTO games (id, white_player_id, black_player_id, time_control, initial_time, increment,
        status, fen, pgn, move_count, white_time_remaining, black_time_remaining, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,'waiting',$7,'',0,$5,$5,NOW())
      RETURNING *
    `, [gameId, whiteId, blackId, timeControl, tc.initial, tc.increment, chess.fen()]);

    const game = result.rows[0];

    // Get player info
    const players = await query(
      'SELECT id, username, rating_rapid, rating_blitz, rating_bullet, avatar FROM users WHERE id = ANY($1)',
      [[whiteId, blackId]]
    );

    const playerMap = {};
    players.rows.forEach(p => playerMap[p.id] = p);

    res.status(201).json({
      ...game,
      white_player: playerMap[whiteId],
      black_player: playerMap[blackId]
    });
  } catch (error) {
    logger.error('Create game error:', error);
    res.status(500).json({ error: 'Failed to create game' });
  }
};

const getGame = async (req, res) => {
  try {
    const { id } = req.params;
    
    const cached = await cache.get(`game:${id}`);
    if (cached) return res.json(cached);

    const result = await query(`
      SELECT g.*, 
        wp.username as white_username, wp.rating_rapid as white_rating, wp.avatar as white_avatar,
        bp.username as black_username, bp.rating_rapid as black_rating, bp.avatar as black_avatar
      FROM games g
      LEFT JOIN users wp ON g.white_player_id = wp.id
      LEFT JOIN users bp ON g.black_player_id = bp.id
      WHERE g.id = $1
    `, [id]);

    if (!result.rows.length) return res.status(404).json({ error: 'Game not found' });

    const game = result.rows[0];

    // Get moves
    const movesResult = await query(
      'SELECT * FROM moves WHERE game_id = $1 ORDER BY move_number ASC',
      [id]
    );
    game.moves = movesResult.rows;

    if (game.status === 'completed') {
      await cache.set(`game:${id}`, game, 3600);
    }

    res.json(game);
  } catch (error) {
    logger.error('Get game error:', error);
    res.status(500).json({ error: 'Failed to get game' });
  }
};

const getGames = async (req, res) => {
  try {
    const { player, opening, minRating, maxRating, dateFrom, dateTo, page = 1, limit = 20, status = 'completed' } = req.query;
    const offset = (page - 1) * limit;
    
    let conditions = ['g.status = $1'];
    let params = [status];
    let paramCount = 1;

    if (player) {
      paramCount++;
      conditions.push(`(wp.username ILIKE $${paramCount} OR bp.username ILIKE $${paramCount})`);
      params.push(`%${player}%`);
    }
    if (opening) {
      paramCount++;
      conditions.push(`g.opening_name ILIKE $${paramCount}`);
      params.push(`%${opening}%`);
    }
    if (minRating) {
      paramCount++;
      conditions.push(`(wp.rating_rapid >= $${paramCount} OR bp.rating_rapid >= $${paramCount})`);
      params.push(parseInt(minRating));
    }
    if (maxRating) {
      paramCount++;
      conditions.push(`(wp.rating_rapid <= $${paramCount} AND bp.rating_rapid <= $${paramCount})`);
      params.push(parseInt(maxRating));
    }
    if (dateFrom) {
      paramCount++;
      conditions.push(`g.created_at >= $${paramCount}`);
      params.push(dateFrom);
    }
    if (dateTo) {
      paramCount++;
      conditions.push(`g.created_at <= $${paramCount}`);
      params.push(dateTo);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const countResult = await query(`
      SELECT COUNT(*) FROM games g
      LEFT JOIN users wp ON g.white_player_id = wp.id
      LEFT JOIN users bp ON g.black_player_id = bp.id
      ${whereClause}
    `, params);

    paramCount++;
    params.push(parseInt(limit));
    paramCount++;
    params.push(offset);

    const gamesResult = await query(`
      SELECT g.id, g.time_control, g.status, g.result, g.opening_name, g.move_count,
             g.created_at, g.ended_at,
             wp.username as white_username, wp.rating_rapid as white_rating, wp.avatar as white_avatar,
             bp.username as black_username, bp.rating_rapid as black_rating, bp.avatar as black_avatar
      FROM games g
      LEFT JOIN users wp ON g.white_player_id = wp.id
      LEFT JOIN users bp ON g.black_player_id = bp.id
      ${whereClause}
      ORDER BY g.created_at DESC
      LIMIT $${paramCount - 1} OFFSET $${paramCount}
    `, params);

    res.json({
      games: gamesResult.rows,
      total: parseInt(countResult.rows[0].count),
      page: parseInt(page),
      limit: parseInt(limit),
      pages: Math.ceil(parseInt(countResult.rows[0].count) / limit)
    });
  } catch (error) {
    logger.error('Get games error:', error);
    res.status(500).json({ error: 'Failed to get games' });
  }
};

const getUserGames = async (req, res) => {
  try {
    const { username } = req.params;
    const { page = 1, limit = 20, timeControl } = req.query;
    const offset = (page - 1) * limit;

    const userResult = await query('SELECT id FROM users WHERE username = $1', [username]);
    if (!userResult.rows.length) return res.status(404).json({ error: 'User not found' });
    
    const userId = userResult.rows[0].id;
    let conditions = ['(g.white_player_id = $1 OR g.black_player_id = $1)', "g.status = 'completed'"];
    let params = [userId];

    if (timeControl) {
      params.push(timeControl);
      conditions.push(`g.time_control = $${params.length}`);
    }

    const result = await query(`
      SELECT g.id, g.time_control, g.status, g.result, g.opening_name, g.move_count,
             g.created_at, g.white_player_id, g.black_player_id,
             wp.username as white_username, wp.rating_rapid as white_rating,
             bp.username as black_username, bp.rating_rapid as black_rating
      FROM games g
      LEFT JOIN users wp ON g.white_player_id = wp.id
      LEFT JOIN users bp ON g.black_player_id = bp.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY g.created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `, [...params, parseInt(limit), offset]);

    res.json({ games: result.rows, page: parseInt(page), limit: parseInt(limit) });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get user games' });
  }
};

module.exports = { createGame, getGame, getGames, getUserGames, TIME_CONTROLS };
