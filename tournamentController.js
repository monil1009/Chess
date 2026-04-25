const { v4: uuidv4 } = require('uuid');
const { query, getClient } = require('../config/database');
const { cache } = require('../config/redis');
const logger = require('../utils/logger');

const createTournament = async (req, res) => {
  try {
    const { name, type, timeControl, rounds, startTime, maxPlayers, minRating, maxRating, description } = req.body;
    
    if (!['arena', 'swiss'].includes(type)) {
      return res.status(400).json({ error: 'Tournament type must be arena or swiss' });
    }

    const id = uuidv4();
    const result = await query(`
      INSERT INTO tournaments (id, name, type, time_control, rounds, start_time, max_players, 
        min_rating, max_rating, description, status, created_by, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'upcoming',$11,NOW())
      RETURNING *
    `, [id, name, type, timeControl, rounds || 7, startTime, maxPlayers || 50, 
        minRating || 0, maxRating || 3000, description, req.user.id]);

    res.status(201).json(result.rows[0]);
  } catch (error) {
    logger.error('Create tournament error:', error);
    res.status(500).json({ error: 'Failed to create tournament' });
  }
};

const getTournaments = async (req, res) => {
  try {
    const { status = 'upcoming', page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;

    const result = await query(`
      SELECT t.*, u.username as creator_name,
             COUNT(tp.user_id) as player_count
      FROM tournaments t
      LEFT JOIN users u ON t.created_by = u.id
      LEFT JOIN tournament_players tp ON t.id = tp.tournament_id
      WHERE t.status = $1
      GROUP BY t.id, u.username
      ORDER BY t.start_time ASC
      LIMIT $2 OFFSET $3
    `, [status, parseInt(limit), offset]);

    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get tournaments' });
  }
};

const getTournament = async (req, res) => {
  try {
    const { id } = req.params;
    
    const cached = await cache.get(`tournament:${id}`);
    if (cached && cached.status === 'completed') return res.json(cached);

    const result = await query(`
      SELECT t.*, u.username as creator_name
      FROM tournaments t
      LEFT JOIN users u ON t.created_by = u.id
      WHERE t.id = $1
    `, [id]);

    if (!result.rows.length) return res.status(404).json({ error: 'Tournament not found' });

    const tournament = result.rows[0];

    // Get standings
    const standings = await query(`
      SELECT tp.*, u.username, u.avatar, u.rating_rapid, u.rating_blitz
      FROM tournament_players tp
      JOIN users u ON tp.user_id = u.id
      WHERE tp.tournament_id = $1
      ORDER BY tp.score DESC, tp.buchholz DESC, tp.tiebreak DESC
    `, [id]);

    // Get current round games
    const games = await query(`
      SELECT tg.*, 
             wp.username as white_username, bp.username as black_username,
             g.result, g.status as game_status
      FROM tournament_games tg
      JOIN users wp ON tg.white_player_id = wp.id
      JOIN users bp ON tg.black_player_id = bp.id
      LEFT JOIN games g ON tg.game_id = g.id
      WHERE tg.tournament_id = $1 AND tg.round = $2
      ORDER BY tg.board_number
    `, [id, tournament.current_round || 1]);

    tournament.standings = standings.rows;
    tournament.current_games = games.rows;

    if (tournament.status === 'completed') {
      await cache.set(`tournament:${id}`, tournament, 3600);
    }

    res.json(tournament);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get tournament' });
  }
};

const joinTournament = async (req, res) => {
  try {
    const { id } = req.params;
    
    const tournament = await query('SELECT * FROM tournaments WHERE id = $1', [id]);
    if (!tournament.rows.length) return res.status(404).json({ error: 'Tournament not found' });
    
    const t = tournament.rows[0];
    if (t.status !== 'upcoming') return res.status(400).json({ error: 'Tournament is not accepting registrations' });
    
    // Check rating requirements
    const userRating = req.user.rating_rapid;
    if (userRating < t.min_rating || userRating > t.max_rating) {
      return res.status(400).json({ error: 'Rating not within tournament requirements' });
    }
    
    // Check if already joined
    const existing = await query(
      'SELECT id FROM tournament_players WHERE tournament_id = $1 AND user_id = $2',
      [id, req.user.id]
    );
    if (existing.rows.length) return res.status(400).json({ error: 'Already registered' });
    
    // Check capacity
    const playerCount = await query('SELECT COUNT(*) FROM tournament_players WHERE tournament_id = $1', [id]);
    if (parseInt(playerCount.rows[0].count) >= t.max_players) {
      return res.status(400).json({ error: 'Tournament is full' });
    }

    await query(`
      INSERT INTO tournament_players (tournament_id, user_id, score, buchholz, tiebreak, joined_at)
      VALUES ($1, $2, 0, 0, 0, NOW())
    `, [id, req.user.id]);

    res.json({ message: 'Successfully joined tournament' });
  } catch (error) {
    if (error.code === '23505') return res.status(400).json({ error: 'Already registered' });
    res.status(500).json({ error: 'Failed to join tournament' });
  }
};

const leaveTournament = async (req, res) => {
  try {
    const { id } = req.params;
    
    const tournament = await query('SELECT status FROM tournaments WHERE id = $1', [id]);
    if (!tournament.rows.length) return res.status(404).json({ error: 'Not found' });
    if (tournament.rows[0].status !== 'upcoming') {
      return res.status(400).json({ error: 'Cannot leave started tournament' });
    }

    await query('DELETE FROM tournament_players WHERE tournament_id = $1 AND user_id = $2', [id, req.user.id]);
    res.json({ message: 'Left tournament' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to leave tournament' });
  }
};

module.exports = { createTournament, getTournaments, getTournament, joinTournament, leaveTournament };
