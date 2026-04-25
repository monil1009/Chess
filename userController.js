const { query } = require('../config/database');
const { cache } = require('../config/redis');
const bcrypt = require('bcryptjs');

const getProfile = async (req, res) => {
  try {
    const { username } = req.params;
    
    const cached = await cache.get(`profile:${username}`);
    if (cached) return res.json(cached);

    const result = await query(`
      SELECT u.id, u.username, u.role, u.rating_rapid, u.rating_blitz, u.rating_bullet, 
             u.rating_puzzle, u.avatar, u.country, u.bio, u.created_at, u.last_seen,
             u.puzzle_streak, u.max_puzzle_streak,
             COUNT(DISTINCT g.id) FILTER (WHERE g.status = 'completed') as games_played,
             COUNT(DISTINCT g.id) FILTER (WHERE g.status = 'completed' AND (
               (g.white_player_id = u.id AND g.result = 'white') OR
               (g.black_player_id = u.id AND g.result = 'black')
             )) as games_won,
             COUNT(DISTINCT g.id) FILTER (WHERE g.status = 'completed' AND g.result = 'draw') as games_drawn
      FROM users u
      LEFT JOIN games g ON (g.white_player_id = u.id OR g.black_player_id = u.id)
      WHERE u.username = $1
      GROUP BY u.id
    `, [username]);

    if (!result.rows.length) return res.status(404).json({ error: 'User not found' });
    
    const user = result.rows[0];
    
    // Get rating history (last 30 days)
    const ratingHistory = await query(`
      SELECT DATE(created_at) as date, 
             AVG(rating_after) as rating, 
             time_control_type
      FROM rating_history
      WHERE user_id = $1 AND created_at > NOW() - INTERVAL '90 days'
      GROUP BY DATE(created_at), time_control_type
      ORDER BY date ASC
    `, [user.id]);

    // Get recent games
    const recentGames = await query(`
      SELECT g.id, g.time_control, g.result, g.opening_name, g.move_count, g.created_at,
             g.white_player_id, g.black_player_id,
             wp.username as white_username, wp.rating_rapid as white_rating,
             bp.username as black_username, bp.rating_rapid as black_rating
      FROM games g
      LEFT JOIN users wp ON g.white_player_id = wp.id
      LEFT JOIN users bp ON g.black_player_id = bp.id
      WHERE (g.white_player_id = $1 OR g.black_player_id = $1) AND g.status = 'completed'
      ORDER BY g.created_at DESC
      LIMIT 10
    `, [user.id]);

    const profile = {
      ...user,
      rating_history: ratingHistory.rows,
      recent_games: recentGames.rows,
      win_rate: user.games_played > 0 ? Math.round(user.games_won / user.games_played * 100) : 0
    };

    await cache.set(`profile:${username}`, profile, 120);
    res.json(profile);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get profile' });
  }
};

const updateProfile = async (req, res) => {
  try {
    const { bio, country, avatar } = req.body;
    
    const result = await query(`
      UPDATE users SET bio = $1, country = $2, avatar = $3 WHERE id = $4
      RETURNING id, username, bio, country, avatar
    `, [bio || null, country || null, avatar || null, req.user.id]);

    await cache.del(`profile:${req.user.username}`);
    await cache.del(`user:${req.user.id}`);
    
    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update profile' });
  }
};

const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    
    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    const userResult = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    const valid = await bcrypt.compare(currentPassword, userResult.rows[0].password_hash);
    
    if (!valid) return res.status(401).json({ error: 'Current password incorrect' });

    const hashedPassword = await bcrypt.hash(newPassword, 12);
    await query('UPDATE users SET password_hash = $1 WHERE id = $2', [hashedPassword, req.user.id]);
    
    res.json({ message: 'Password changed successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to change password' });
  }
};

const searchUsers = async (req, res) => {
  try {
    const { q, page = 1, limit = 20 } = req.query;
    if (!q || q.length < 2) return res.status(400).json({ error: 'Search query too short' });
    
    const offset = (page - 1) * limit;
    const result = await query(`
      SELECT id, username, rating_rapid, rating_blitz, avatar, country, last_seen
      FROM users 
      WHERE username ILIKE $1 AND is_banned = false
      ORDER BY rating_rapid DESC
      LIMIT $2 OFFSET $3
    `, [`%${q}%`, parseInt(limit), offset]);

    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Search failed' });
  }
};

const getLeaderboard = async (req, res) => {
  try {
    const { type = 'rapid', page = 1, limit = 50 } = req.query;
    const offset = (page - 1) * limit;
    
    const ratingCol = `rating_${type}`;
    const validTypes = ['rapid', 'blitz', 'bullet', 'puzzle'];
    if (!validTypes.includes(type)) return res.status(400).json({ error: 'Invalid rating type' });

    const cached = await cache.get(`leaderboard:${type}:${page}`);
    if (cached) return res.json(cached);

    const result = await query(`
      SELECT id, username, avatar, country, ${ratingCol} as rating,
             ROW_NUMBER() OVER (ORDER BY ${ratingCol} DESC) as rank
      FROM users 
      WHERE is_banned = false AND last_seen > NOW() - INTERVAL '30 days'
      ORDER BY ${ratingCol} DESC
      LIMIT $1 OFFSET $2
    `, [parseInt(limit), offset]);

    await cache.set(`leaderboard:${type}:${page}`, result.rows, 300);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get leaderboard' });
  }
};

module.exports = { getProfile, updateProfile, changePassword, searchUsers, getLeaderboard };
