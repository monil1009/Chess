const { query } = require('../config/database');
const { cache } = require('../config/redis');

const getStats = async (req, res) => {
  try {
    const cached = await cache.get('admin:stats');
    if (cached) return res.json(cached);

    const [users, games, puzzles, activeTournaments] = await Promise.all([
      query('SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL \'7 days\') as new_this_week FROM users'),
      query('SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE status = \'active\') as live FROM games'),
      query('SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE is_active = true) as active FROM puzzles'),
      query('SELECT COUNT(*) FROM tournaments WHERE status IN (\'upcoming\', \'active\')')
    ]);

    const stats = {
      users: { total: parseInt(users.rows[0].total), new_this_week: parseInt(users.rows[0].new_this_week) },
      games: { total: parseInt(games.rows[0].total), live: parseInt(games.rows[0].live) },
      puzzles: { total: parseInt(puzzles.rows[0].total), active: parseInt(puzzles.rows[0].active) },
      tournaments: { active: parseInt(activeTournaments.rows[0].count) }
    };

    await cache.set('admin:stats', stats, 60);
    res.json(stats);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get stats' });
  }
};

const getUsers = async (req, res) => {
  try {
    const { page = 1, limit = 50, search, role } = req.query;
    const offset = (page - 1) * limit;
    
    let conditions = [];
    let params = [];
    
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(username ILIKE $${params.length} OR email ILIKE $${params.length})`);
    }
    if (role) {
      params.push(role);
      conditions.push(`role = $${params.length}`);
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const result = await query(`
      SELECT id, username, email, role, rating_rapid, rating_blitz, is_banned, created_at, last_seen
      FROM users ${where}
      ORDER BY created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `, [...params, parseInt(limit), offset]);

    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get users' });
  }
};

const banUser = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    
    await query('UPDATE users SET is_banned = true, ban_reason = $1 WHERE id = $2', [reason, id]);
    await cache.del(`user:${id}`);
    
    res.json({ message: 'User banned' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to ban user' });
  }
};

const unbanUser = async (req, res) => {
  try {
    const { id } = req.params;
    await query('UPDATE users SET is_banned = false, ban_reason = NULL WHERE id = $1', [id]);
    await cache.del(`user:${id}`);
    res.json({ message: 'User unbanned' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to unban user' });
  }
};

const updatePuzzle = async (req, res) => {
  try {
    const { id } = req.params;
    const { rating, themes, is_active } = req.body;
    
    const result = await query(`
      UPDATE puzzles SET rating = COALESCE($1, rating), themes = COALESCE($2, themes), 
        is_active = COALESCE($3, is_active) WHERE id = $4 RETURNING *
    `, [rating, themes, is_active, id]);

    await cache.del(`puzzle:${id}`);
    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update puzzle' });
  }
};

const setUserRole = async (req, res) => {
  try {
    const { id } = req.params;
    const { role } = req.body;
    if (!['user', 'moderator', 'admin'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }
    
    await query('UPDATE users SET role = $1 WHERE id = $2', [role, id]);
    await cache.del(`user:${id}`);
    res.json({ message: 'Role updated' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update role' });
  }
};

module.exports = { getStats, getUsers, banUser, unbanUser, updatePuzzle, setUserRole };
