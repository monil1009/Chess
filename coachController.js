'use strict';
const { v4: uuidv4 } = require('uuid');
const { query }  = require('../config/database');
const { cache }  = require('../config/redis');
const logger     = require('../utils/logger');

// ── Register / update coach profile ──────────────────────────────────────
const registerCoach = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      display_name, tagline, bio, specialties = [], languages = ['English'],
      fide_rating, fide_title, hourly_rate, currency = 'USD',
      timezone = 'UTC', intro_video_url,
    } = req.body;

    if (!display_name || display_name.trim().length < 2)
      return res.status(400).json({ error: 'Display name required (min 2 chars)' });
    if (!hourly_rate || hourly_rate < 1)
      return res.status(400).json({ error: 'Hourly rate must be at least 1' });

    const existing = await query('SELECT id FROM coaches WHERE user_id = $1', [userId]);

    let coach;
    if (existing.rows.length) {
      const r = await query(`
        UPDATE coaches SET
          display_name=$1, tagline=$2, bio=$3, specialties=$4, languages=$5,
          fide_rating=$6, fide_title=$7, hourly_rate=$8, currency=$9,
          timezone=$10, intro_video_url=$11, updated_at=NOW()
        WHERE user_id=$12 RETURNING *
      `, [display_name.trim(), tagline, bio, specialties, languages,
          fide_rating || null, fide_title || null, hourly_rate,
          currency, timezone, intro_video_url || null, userId]);
      coach = r.rows[0];
    } else {
      const r = await query(`
        INSERT INTO coaches
          (user_id, display_name, tagline, bio, specialties, languages,
           fide_rating, fide_title, hourly_rate, currency, timezone, intro_video_url)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *
      `, [userId, display_name.trim(), tagline, bio, specialties, languages,
          fide_rating || null, fide_title || null, hourly_rate,
          currency, timezone, intro_video_url || null]);
      coach = r.rows[0];
      // update user role so dashboard shows coach tools
      await query("UPDATE users SET role='coach' WHERE id=$1 AND role='user'", [userId]);
    }

    await cache.del(`coach:${coach.id}`);
    res.json(coach);
  } catch (err) {
    logger.error('registerCoach:', err);
    res.status(500).json({ error: 'Failed to save coach profile' });
  }
};

// ── List coaches (with filters, sorting, pagination) ─────────────────────
const listCoaches = async (req, res) => {
  try {
    const {
      specialty, minRate, maxRate, title, minRating,
      sort = 'rating', page = 1, limit = 12,
    } = req.query;

    const params = [];
    const where  = ['c.is_active = true'];

    if (specialty) {
      params.push(specialty);
      where.push(`$${params.length} = ANY(c.specialties)`);
    }
    if (minRate) { params.push(Number(minRate)); where.push(`c.hourly_rate >= $${params.length}`); }
    if (maxRate) { params.push(Number(maxRate)); where.push(`c.hourly_rate <= $${params.length}`); }
    if (title)   { params.push(title);           where.push(`c.fide_title = $${params.length}`);   }
    if (minRating){ params.push(Number(minRating)); where.push(`c.fide_rating >= $${params.length}`); }

    const orderMap = {
      rating:    'c.avg_rating DESC NULLS LAST',
      sessions:  'c.total_sessions DESC',
      price_asc: 'c.hourly_rate ASC',
      price_desc:'c.hourly_rate DESC',
      newest:    'c.created_at DESC',
    };
    const orderBy = orderMap[sort] || orderMap.rating;

    const offset = (Number(page) - 1) * Number(limit);
    params.push(Number(limit), offset);

    const rows = await query(`
      SELECT c.*, u.username, u.avatar AS user_avatar,
             u.rating_rapid, u.rating_blitz
      FROM coaches c
      JOIN users u ON u.id = c.user_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${orderBy}
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `, params);

    const countParams = params.slice(0, -2);
    const totalRes = await query(`
      SELECT COUNT(*) FROM coaches c
      JOIN users u ON u.id = c.user_id
      WHERE ${where.join(' AND ')}
    `, countParams);

    res.json({
      coaches: rows.rows,
      total:   parseInt(totalRes.rows[0].count),
      page:    Number(page),
      pages:   Math.ceil(parseInt(totalRes.rows[0].count) / Number(limit)),
    });
  } catch (err) {
    logger.error('listCoaches:', err);
    res.status(500).json({ error: 'Failed to list coaches' });
  }
};

// ── Get single coach profile ──────────────────────────────────────────────
const getCoach = async (req, res) => {
  try {
    const { coachId } = req.params;
    const cacheKey = `coach:${coachId}`;
    const hit = await cache.get(cacheKey);
    if (hit) return res.json(hit);

    const r = await query(`
      SELECT c.*, u.username, u.bio AS user_bio, u.country,
             u.rating_rapid, u.rating_blitz, u.avatar AS user_avatar
      FROM coaches c
      JOIN users u ON u.id = c.user_id
      WHERE c.id = $1 AND c.is_active = true
    `, [coachId]);

    if (!r.rows.length) return res.status(404).json({ error: 'Coach not found' });

    // fetch availability
    const avail = await query(
      'SELECT * FROM coach_availability WHERE coach_id = $1 AND is_active = true ORDER BY day_of_week, start_time',
      [coachId]
    );

    // fetch recent reviews
    const reviews = await query(`
      SELECT cs.student_rating, cs.student_review, cs.created_at,
             u.username AS student_name, u.avatar AS student_avatar
      FROM coaching_sessions cs
      JOIN users u ON u.id = cs.student_id
      WHERE cs.coach_id = $1 AND cs.student_rating IS NOT NULL
      ORDER BY cs.created_at DESC LIMIT 10
    `, [coachId]);

    const profile = { ...r.rows[0], availability: avail.rows, reviews: reviews.rows };
    await cache.set(cacheKey, profile, 120);
    res.json(profile);
  } catch (err) {
    logger.error('getCoach:', err);
    res.status(500).json({ error: 'Failed to load coach' });
  }
};

// ── Get my coach profile (for edit form) ─────────────────────────────────
const getMyCoachProfile = async (req, res) => {
  try {
    const r = await query('SELECT * FROM coaches WHERE user_id = $1', [req.user.id]);
    if (!r.rows.length) return res.status(404).json({ error: 'Not a coach yet' });

    const avail = await query(
      'SELECT * FROM coach_availability WHERE coach_id=$1 ORDER BY day_of_week, start_time',
      [r.rows[0].id]
    );
    res.json({ ...r.rows[0], availability: avail.rows });
  } catch (err) {
    res.status(500).json({ error: 'Failed' });
  }
};

// ── Availability management ───────────────────────────────────────────────
const setAvailability = async (req, res) => {
  try {
    const { slots } = req.body; // [{day_of_week, start_time, end_time}]
    if (!Array.isArray(slots)) return res.status(400).json({ error: 'slots must be an array' });

    const coach = await query('SELECT id FROM coaches WHERE user_id=$1', [req.user.id]);
    if (!coach.rows.length) return res.status(403).json({ error: 'Not a coach' });
    const coachId = coach.rows[0].id;

    // Replace all slots
    await query('DELETE FROM coach_availability WHERE coach_id=$1', [coachId]);
    for (const s of slots) {
      await query(
        'INSERT INTO coach_availability (coach_id, day_of_week, start_time, end_time) VALUES ($1,$2,$3,$4)',
        [coachId, s.day_of_week, s.start_time, s.end_time]
      );
    }

    await cache.del(`coach:${coachId}`);
    res.json({ ok: true, count: slots.length });
  } catch (err) {
    logger.error('setAvailability:', err);
    res.status(500).json({ error: 'Failed to set availability' });
  }
};

// ── Book a session ────────────────────────────────────────────────────────
const bookSession = async (req, res) => {
  try {
    const { coachId } = req.params;
    const {
      scheduled_at, duration_mins = 60, topic, notes,
    } = req.body;
    const studentId = req.user.id;

    // Prevent booking self
    const coach = await query('SELECT * FROM coaches WHERE id=$1 AND is_active=true', [coachId]);
    if (!coach.rows.length) return res.status(404).json({ error: 'Coach not found' });
    if (coach.rows[0].user_id === studentId)
      return res.status(400).json({ error: 'Cannot book yourself' });

    // Check no clash
    const clash = await query(`
      SELECT id FROM coaching_sessions
      WHERE coach_id=$1 AND status IN ('pending','confirmed')
        AND scheduled_at BETWEEN $2::timestamptz - INTERVAL '1 minute'
                              AND $2::timestamptz + ($3 || ' minutes')::interval
    `, [coachId, scheduled_at, duration_mins]);
    if (clash.rows.length) return res.status(409).json({ error: 'Slot already booked' });

    // Apply subscription discount
    const subRes = await query(
      'SELECT sp.coach_discount_pct FROM user_subscriptions us JOIN subscription_plans sp ON sp.id=us.plan_id WHERE us.user_id=$1 AND us.status=\'active\'',
      [studentId]
    );
    const discount = subRes.rows[0]?.coach_discount_pct || 0;
    const baseAmt  = Number(coach.rows[0].hourly_rate) * (duration_mins / 60);
    const amount   = parseFloat((baseAmt * (1 - discount / 100)).toFixed(2));

    const r = await query(`
      INSERT INTO coaching_sessions
        (coach_id, student_id, scheduled_at, duration_mins, topic, notes, amount_paid, currency, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending') RETURNING *
    `, [coachId, studentId, scheduled_at, duration_mins, topic, notes,
        amount, coach.rows[0].currency]);

    // Increment student count if first booking with this coach
    await query(`
      UPDATE coaches SET total_students = total_students +
        CASE WHEN (SELECT COUNT(*) FROM coaching_sessions
                   WHERE coach_id=$1 AND student_id=$2) = 1 THEN 1 ELSE 0 END
      WHERE id=$1
    `, [coachId, studentId]);

    await cache.del(`coach:${coachId}`);
    res.status(201).json({ ...r.rows[0], applied_discount_pct: discount });
  } catch (err) {
    logger.error('bookSession:', err);
    res.status(500).json({ error: 'Booking failed' });
  }
};

// ── Get sessions (coach: their sessions; student: their bookings) ─────────
const getMySessions = async (req, res) => {
  try {
    const userId = req.user.id;
    const { role = 'student', status } = req.query;

    const coachRow = await query('SELECT id FROM coaches WHERE user_id=$1', [userId]);
    const isCoach  = coachRow.rows.length > 0;

    let rows;
    if (role === 'coach' && isCoach) {
      const coachId = coachRow.rows[0].id;
      const statusFilter = status ? `AND cs.status = '${status}'` : '';
      rows = await query(`
        SELECT cs.*, u.username AS student_name, u.avatar AS student_avatar,
               u.rating_rapid AS student_rating
        FROM coaching_sessions cs
        JOIN users u ON u.id = cs.student_id
        WHERE cs.coach_id = $1 ${statusFilter}
        ORDER BY cs.scheduled_at DESC LIMIT 50
      `, [coachId]);
    } else {
      const statusFilter = status ? `AND cs.status = '${status}'` : '';
      rows = await query(`
        SELECT cs.*, c.display_name AS coach_name, c.avatar AS coach_avatar,
               c.hourly_rate, c.fide_title,
               u.username AS coach_username
        FROM coaching_sessions cs
        JOIN coaches c ON c.id = cs.coach_id
        JOIN users u ON u.id = c.user_id
        WHERE cs.student_id = $1 ${statusFilter}
        ORDER BY cs.scheduled_at DESC LIMIT 50
      `, [userId]);
    }

    res.json(rows.rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load sessions' });
  }
};

// ── Update session (coach confirms/completes, student cancels) ────────────
const updateSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { status, meeting_link, coach_notes } = req.body;
    const userId = req.user.id;

    const r = await query('SELECT cs.*, c.user_id AS coach_user_id FROM coaching_sessions cs JOIN coaches c ON c.id=cs.coach_id WHERE cs.id=$1', [sessionId]);
    if (!r.rows.length) return res.status(404).json({ error: 'Session not found' });

    const session = r.rows[0];
    const isCoach   = session.coach_user_id === userId;
    const isStudent = session.student_id   === userId;
    if (!isCoach && !isStudent) return res.status(403).json({ error: 'Not authorized' });

    const allowed = isCoach
      ? ['confirmed','completed','cancelled']
      : ['cancelled'];
    if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status transition' });

    await query(`
      UPDATE coaching_sessions SET status=$1, meeting_link=COALESCE($2,meeting_link),
        coach_notes=COALESCE($3,coach_notes), updated_at=NOW() WHERE id=$4
    `, [status, meeting_link || null, coach_notes || null, sessionId]);

    // Update coach stats
    if (status === 'completed') {
      await query('UPDATE coaches SET total_sessions=total_sessions+1 WHERE id=$1', [session.coach_id]);
    }

    res.json({ ok: true, status });
  } catch (err) {
    res.status(500).json({ error: 'Update failed' });
  }
};

// ── Leave a review ────────────────────────────────────────────────────────
const leaveReview = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { rating, review } = req.body;
    const userId = req.user.id;

    if (!rating || rating < 1 || rating > 5)
      return res.status(400).json({ error: 'Rating must be 1–5' });

    const r = await query(
      'SELECT * FROM coaching_sessions WHERE id=$1 AND student_id=$2 AND status=\'completed\'',
      [sessionId, userId]
    );
    if (!r.rows.length)
      return res.status(404).json({ error: 'Completed session not found' });
    if (r.rows[0].student_rating)
      return res.status(409).json({ error: 'Already reviewed' });

    await query(
      'UPDATE coaching_sessions SET student_rating=$1, student_review=$2 WHERE id=$3',
      [rating, review, sessionId]
    );

    // Recompute coach avg
    await query(`
      UPDATE coaches
      SET avg_rating = (
        SELECT ROUND(AVG(student_rating)::numeric, 2)
        FROM coaching_sessions WHERE coach_id=$1 AND student_rating IS NOT NULL
      ),
      rating_count = (
        SELECT COUNT(*) FROM coaching_sessions WHERE coach_id=$1 AND student_rating IS NOT NULL
      )
      WHERE id=$1
    `, [r.rows[0].coach_id]);

    await cache.del(`coach:${r.rows[0].coach_id}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Review failed' });
  }
};

module.exports = {
  registerCoach, listCoaches, getCoach, getMyCoachProfile,
  setAvailability, bookSession, getMySessions,
  updateSession, leaveReview,
};
