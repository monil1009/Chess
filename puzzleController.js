const { query } = require('../config/database');
const { cache } = require('../config/redis');
const logger = require('../utils/logger');

const getPuzzle = async (req, res) => {
  try {
    const { id } = req.params;
    
    const cached = await cache.get(`puzzle:${id}`);
    if (cached) return res.json(cached);

    const result = await query('SELECT * FROM puzzles WHERE id = $1 AND is_active = true', [id]);
    if (!result.rows.length) return res.status(404).json({ error: 'Puzzle not found' });

    await cache.set(`puzzle:${id}`, result.rows[0], 3600);
    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get puzzle' });
  }
};

const getRandomPuzzle = async (req, res) => {
  try {
    const { rating, theme, minRating, maxRating } = req.query;
    const userRating = parseInt(rating) || (req.user?.rating_puzzle) || 1500;
    
    let conditions = ['is_active = true'];
    let params = [];
    
    if (theme && theme !== 'all') {
      params.push(`%${theme}%`);
      conditions.push(`themes ILIKE $${params.length}`);
    }
    
    const min = parseInt(minRating) || userRating - 200;
    const max = parseInt(maxRating) || userRating + 200;
    params.push(min, max);
    conditions.push(`rating >= $${params.length - 1} AND rating <= $${params.length}`);

    const result = await query(`
      SELECT * FROM puzzles 
      WHERE ${conditions.join(' AND ')}
      ORDER BY RANDOM() 
      LIMIT 1
    `, params);

    if (!result.rows.length) {
      // Fallback: any puzzle near rating
      const fallback = await query(`
        SELECT * FROM puzzles 
        WHERE is_active = true 
        ORDER BY ABS(rating - $1) 
        LIMIT 1
      `, [userRating]);
      if (!fallback.rows.length) return res.status(404).json({ error: 'No puzzles available' });
      return res.json(fallback.rows[0]);
    }

    res.json(result.rows[0]);
  } catch (error) {
    logger.error('Get random puzzle error:', error);
    res.status(500).json({ error: 'Failed to get puzzle' });
  }
};

const submitPuzzleSolution = async (req, res) => {
  try {
    const { id } = req.params;
    const { moves, timeSpent, solved } = req.body;

    const puzzleResult = await query('SELECT * FROM puzzles WHERE id = $1', [id]);
    if (!puzzleResult.rows.length) return res.status(404).json({ error: 'Puzzle not found' });
    
    const puzzle = puzzleResult.rows[0];
    const correctMoves = puzzle.solution_moves.split(' ');
    
    let isCorrect = solved;
    if (moves && Array.isArray(moves)) {
      isCorrect = moves.length === correctMoves.length && 
                  moves.every((m, i) => m === correctMoves[i]);
    }

    if (req.user) {
      // Update puzzle rating (Glicko-like)
      const oldPuzzleRating = puzzle.rating;
      const oldUserRating = req.user.rating_puzzle;
      
      const K = 32;
      const expected = 1 / (1 + Math.pow(10, (oldPuzzleRating - oldUserRating) / 400));
      const actual = isCorrect ? 1 : 0;
      const newUserRating = Math.round(oldUserRating + K * (actual - expected));
      const newPuzzleRating = Math.round(oldPuzzleRating + K * (expected - actual));

      // Record attempt
      await query(`
        INSERT INTO puzzle_attempts (user_id, puzzle_id, solved, time_spent, moves_played, rating_before, rating_after, created_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
      `, [req.user.id, id, isCorrect, timeSpent, moves?.join(' ') || '', oldUserRating, newUserRating]);

      // Update ratings
      await query('UPDATE users SET rating_puzzle = $1 WHERE id = $2', [newUserRating, req.user.id]);
      await query(`
        UPDATE puzzles SET 
          rating = $1, 
          attempts = attempts + 1,
          solves = solves + $2
        WHERE id = $3
      `, [newPuzzleRating, isCorrect ? 1 : 0, id]);

      // Update streak
      if (isCorrect) {
        await query(`
          UPDATE users SET 
            puzzle_streak = puzzle_streak + 1,
            max_puzzle_streak = GREATEST(max_puzzle_streak, puzzle_streak + 1)
          WHERE id = $1
        `, [req.user.id]);
      } else {
        await query('UPDATE users SET puzzle_streak = 0 WHERE id = $1', [req.user.id]);
      }

      return res.json({
        correct: isCorrect,
        solution: puzzle.solution_moves,
        rating: { before: oldUserRating, after: newUserRating, change: newUserRating - oldUserRating }
      });
    }

    res.json({ correct: isCorrect, solution: puzzle.solution_moves });
  } catch (error) {
    logger.error('Submit puzzle error:', error);
    res.status(500).json({ error: 'Failed to submit solution' });
  }
};

const getPuzzleThemes = async (req, res) => {
  try {
    const themes = [
      { id: 'fork', name: 'Fork', count: 0 },
      { id: 'pin', name: 'Pin', count: 0 },
      { id: 'skewer', name: 'Skewer', count: 0 },
      { id: 'discoveredAttack', name: 'Discovered Attack', count: 0 },
      { id: 'doubleCheck', name: 'Double Check', count: 0 },
      { id: 'mateIn1', name: 'Mate in 1', count: 0 },
      { id: 'mateIn2', name: 'Mate in 2', count: 0 },
      { id: 'mateIn3', name: 'Mate in 3', count: 0 },
      { id: 'endgame', name: 'Endgame', count: 0 },
      { id: 'opening', name: 'Opening', count: 0 },
      { id: 'middlegame', name: 'Middlegame', count: 0 },
      { id: 'sacrifice', name: 'Sacrifice', count: 0 },
      { id: 'queensideAttack', name: 'Queenside Attack', count: 0 },
      { id: 'kingsideAttack', name: 'Kingside Attack', count: 0 },
      { id: 'promotion', name: 'Promotion', count: 0 },
      { id: 'zugzwang', name: 'Zugzwang', count: 0 },
      { id: 'hangingPiece', name: 'Hanging Piece', count: 0 },
      { id: 'backRankMate', name: 'Back Rank Mate', count: 0 },
    ];

    const cached = await cache.get('puzzle:themes');
    if (cached) return res.json(cached);

    // Get counts
    for (const theme of themes) {
      const result = await query('SELECT COUNT(*) FROM puzzles WHERE themes ILIKE $1 AND is_active = true', [`%${theme.id}%`]);
      theme.count = parseInt(result.rows[0].count);
    }

    await cache.set('puzzle:themes', themes, 3600);
    res.json(themes);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get themes' });
  }
};

// Puzzle Rush
const startPuzzleRush = async (req, res) => {
  try {
    const userId = req.user?.id;
    const sessionId = require('uuid').v4();
    
    const sessionData = {
      userId,
      sessionId,
      score: 0,
      startTime: Date.now(),
      endTime: Date.now() + 3 * 60 * 1000, // 3 minutes
      puzzlesAttempted: [],
      currentRating: req.user?.rating_puzzle || 1500
    };

    await cache.set(`rush:${sessionId}`, sessionData, 600);

    // Get first puzzle
    const puzzleResult = await query(
      'SELECT * FROM puzzles WHERE is_active = true ORDER BY RANDOM() LIMIT 1'
    );

    res.json({ 
      sessionId,
      endTime: sessionData.endTime,
      puzzle: puzzleResult.rows[0]
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to start puzzle rush' });
  }
};

const submitRushAnswer = async (req, res) => {
  try {
    const { sessionId, puzzleId, correct, moves } = req.body;
    
    const session = await cache.get(`rush:${sessionId}`);
    if (!session) return res.status(404).json({ error: 'Session not found or expired' });
    
    if (Date.now() > session.endTime) {
      // Time up - save score
      await saveRushScore(session);
      await cache.del(`rush:${sessionId}`);
      return res.json({ timeUp: true, score: session.score });
    }

    if (correct) {
      session.score++;
      session.currentRating += 10;
    }
    
    session.puzzlesAttempted.push({ puzzleId, correct });
    
    // Get next puzzle (harder if doing well)
    const minRating = session.currentRating - 100;
    const maxRating = session.currentRating + 200;
    
    const nextPuzzle = await query(`
      SELECT * FROM puzzles 
      WHERE is_active = true 
        AND id != $1 
        AND rating BETWEEN $2 AND $3
        AND id NOT IN (${session.puzzlesAttempted.map((_, i) => `$${i + 4}`).join(',') || "''"})
      ORDER BY RANDOM() LIMIT 1
    `, [puzzleId, minRating, maxRating, ...session.puzzlesAttempted.map(p => p.puzzleId)]);

    await cache.set(`rush:${sessionId}`, session, 600);

    res.json({
      score: session.score,
      nextPuzzle: nextPuzzle.rows[0] || null,
      timeRemaining: session.endTime - Date.now()
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to submit answer' });
  }
};

const saveRushScore = async (session) => {
  try {
    if (!session.userId || session.score === 0) return;
    await query(`
      INSERT INTO puzzle_rush_scores (user_id, score, puzzles_attempted, duration_seconds, created_at)
      VALUES ($1, $2, $3, 180, NOW())
    `, [session.userId, session.score, session.puzzlesAttempted.length]);
  } catch (e) {
    logger.error('Save rush score error:', e);
  }
};

const getRushLeaderboard = async (req, res) => {
  try {
    const cached = await cache.get('rush:leaderboard');
    if (cached) return res.json(cached);

    const result = await query(`
      SELECT u.username, u.avatar, MAX(prs.score) as best_score,
             COUNT(prs.id) as total_games,
             AVG(prs.score) as avg_score
      FROM puzzle_rush_scores prs
      JOIN users u ON prs.user_id = u.id
      GROUP BY u.id, u.username, u.avatar
      ORDER BY best_score DESC
      LIMIT 50
    `);

    await cache.set('rush:leaderboard', result.rows, 300);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get leaderboard' });
  }
};

module.exports = { 
  getPuzzle, getRandomPuzzle, submitPuzzleSolution, 
  getPuzzleThemes, startPuzzleRush, submitRushAnswer, getRushLeaderboard 
};
