const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { query } = require('../config/database');
const { cache } = require('../config/redis');
const logger = require('../utils/logger');

const generateTokens = (userId) => {
  const token = jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });
  const refreshToken = jwt.sign({ userId }, process.env.JWT_REFRESH_SECRET, { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d' });
  return { token, refreshToken };
};

const register = async (req, res) => {
  try {
    const { username, email, password, country } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({ error: 'Username, email and password required' });
    }
    if (username.length < 3 || username.length > 20) {
      return res.status(400).json({ error: 'Username must be 3-20 characters' });
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
      return res.status(400).json({ error: 'Username can only contain letters, numbers, _ and -' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    // Check existing
    const existing = await query('SELECT id FROM users WHERE email = $1 OR username = $2', [email.toLowerCase(), username]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Username or email already taken' });
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    const id = uuidv4();

    const result = await query(`
      INSERT INTO users (id, username, email, password_hash, country, role, rating_rapid, rating_blitz, rating_bullet, rating_puzzle, created_at)
      VALUES ($1, $2, $3, $4, $5, 'user', 1200, 1200, 1200, 1500, NOW())
      RETURNING id, username, email, role, rating_rapid, rating_blitz, rating_bullet, rating_puzzle, country, created_at
    `, [id, username, email.toLowerCase(), hashedPassword, country || null]);

    const user = result.rows[0];
    const { token, refreshToken } = generateTokens(user.id);

    // Store refresh token
    await cache.set(`refresh:${user.id}`, refreshToken, 30 * 24 * 3600);

    res.cookie('token', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 7 * 24 * 3600 * 1000 });

    logger.info(`New user registered: ${username}`);
    res.status(201).json({ user, token, refreshToken });
  } catch (error) {
    logger.error('Register error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
};

const login = async (req, res) => {
  try {
    const { usernameOrEmail, password } = req.body;

    if (!usernameOrEmail || !password) {
      return res.status(400).json({ error: 'Credentials required' });
    }

    const result = await query(
      'SELECT * FROM users WHERE email = $1 OR username = $1',
      [usernameOrEmail.toLowerCase()]
    );

    if (!result.rows.length) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const user = result.rows[0];

    if (user.is_banned) {
      return res.status(403).json({ error: 'Account suspended. Contact support.' });
    }

    const validPassword = await bcrypt.compare(password, user.password_hash);
    if (!validPassword) {
      await query('UPDATE users SET failed_login_attempts = failed_login_attempts + 1 WHERE id = $1', [user.id]);
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Reset failed attempts
    await query('UPDATE users SET failed_login_attempts = 0, last_seen = NOW() WHERE id = $1', [user.id]);

    const { token, refreshToken } = generateTokens(user.id);
    await cache.set(`refresh:${user.id}`, refreshToken, 30 * 24 * 3600);

    const { password_hash, ...safeUser } = user;

    res.cookie('token', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 7 * 24 * 3600 * 1000 });

    res.json({ user: safeUser, token, refreshToken });
  } catch (error) {
    logger.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
};

const logout = async (req, res) => {
  try {
    if (req.token) {
      const decoded = jwt.decode(req.token);
      const ttl = decoded.exp - Math.floor(Date.now() / 1000);
      if (ttl > 0) await cache.set(`blacklist:${req.token}`, true, ttl);
    }
    if (req.user) await cache.del(`refresh:${req.user.id}`);
    
    res.clearCookie('token');
    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Logout failed' });
  }
};

const refreshToken = async (req, res) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) return res.status(401).json({ error: 'Refresh token required' });

    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
    const stored = await cache.get(`refresh:${decoded.userId}`);
    
    if (!stored || stored !== refreshToken) {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }

    const tokens = generateTokens(decoded.userId);
    await cache.set(`refresh:${decoded.userId}`, tokens.refreshToken, 30 * 24 * 3600);

    res.json(tokens);
  } catch {
    res.status(401).json({ error: 'Invalid refresh token' });
  }
};

const getMe = async (req, res) => {
  try {
    const result = await query(`
      SELECT u.id, u.username, u.email, u.role, u.rating_rapid, u.rating_blitz, u.rating_bullet, 
             u.rating_puzzle, u.avatar, u.country, u.bio, u.created_at, u.last_seen,
             COUNT(DISTINCT g.id) as games_played
      FROM users u
      LEFT JOIN games g ON (g.white_player_id = u.id OR g.black_player_id = u.id) AND g.status = 'completed'
      WHERE u.id = $1
      GROUP BY u.id
    `, [req.user.id]);

    if (!result.rows.length) return res.status(404).json({ error: 'User not found' });
    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get user' });
  }
};

module.exports = { register, login, logout, refreshToken, getMe };
