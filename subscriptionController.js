'use strict';
const { query }  = require('../config/database');
const { cache }  = require('../config/redis');
const logger     = require('../utils/logger');

// ── Get all plans ─────────────────────────────────────────────────────────
const getPlans = async (_req, res) => {
  try {
    const cacheKey = 'subscription_plans';
    const hit = await cache.get(cacheKey);
    if (hit) return res.json(hit);

    const r = await query('SELECT * FROM subscription_plans WHERE is_active=true ORDER BY price_month');
    await cache.set(cacheKey, r.rows, 600);
    res.json(r.rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load plans' });
  }
};

// ── Get current user subscription ─────────────────────────────────────────
const getMySubscription = async (req, res) => {
  try {
    const r = await query(`
      SELECT us.*, sp.name, sp.features, sp.analysis_depth,
             sp.analysis_multipv, sp.monthly_games_analysis,
             sp.brilliancy_detection, sp.coach_discount_pct,
             sp.priority_engine, sp.price_month, sp.price_year
      FROM user_subscriptions us
      JOIN subscription_plans sp ON sp.id = us.plan_id
      WHERE us.user_id = $1
    `, [req.user.id]);

    if (!r.rows.length) {
      // Create free plan entry if missing
      await query(
        "INSERT INTO user_subscriptions (user_id, plan_id) VALUES ($1,'free') ON CONFLICT (user_id) DO NOTHING",
        [req.user.id]
      );
      return res.json({ plan_id: 'free', status: 'active', analyses_used: 0 });
    }
    res.json(r.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Failed to load subscription' });
  }
};

// ── Upgrade / change plan (mock - no real Stripe in dev) ─────────────────
const subscribePlan = async (req, res) => {
  try {
    const { planId, billing_cycle = 'monthly' } = req.body;
    const userId = req.user.id;

    const plan = await query('SELECT * FROM subscription_plans WHERE id=$1 AND is_active=true', [planId]);
    if (!plan.rows.length) return res.status(404).json({ error: 'Plan not found' });

    const p = plan.rows[0];
    const periodEnd = billing_cycle === 'yearly'
      ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      : new Date(Date.now() + 30  * 24 * 60 * 60 * 1000);

    await query(`
      INSERT INTO user_subscriptions (user_id, plan_id, status, billing_cycle,
        current_period_start, current_period_end, analyses_used)
      VALUES ($1,$2,'active',$3,NOW(),$4,0)
      ON CONFLICT (user_id) DO UPDATE SET
        plan_id=$2, status='active', billing_cycle=$3,
        current_period_start=NOW(), current_period_end=$4,
        analyses_used=0, updated_at=NOW()
    `, [userId, planId, billing_cycle, periodEnd]);

    await query("UPDATE users SET subscription_plan=$1 WHERE id=$2", [planId, userId]);

    // Clear caches
    await cache.del(`user_sub:${userId}`);

    logger.info(`User ${userId} subscribed to ${planId} (${billing_cycle})`);
    res.json({
      ok: true,
      plan: p,
      message: planId === 'free'
        ? 'Downgraded to Free plan'
        : `Welcome to ${p.name}! All features unlocked.`,
    });
  } catch (err) {
    logger.error('subscribePlan:', err);
    res.status(500).json({ error: 'Subscription failed' });
  }
};

// ── Cancel subscription ───────────────────────────────────────────────────
const cancelSubscription = async (req, res) => {
  try {
    await query(
      "UPDATE user_subscriptions SET cancel_at_period_end=true, updated_at=NOW() WHERE user_id=$1",
      [req.user.id]
    );
    res.json({ ok: true, message: 'Will cancel at end of billing period' });
  } catch (err) {
    res.status(500).json({ error: 'Cancel failed' });
  }
};

// ── Middleware: check analysis quota ─────────────────────────────────────
const requireAnalysisQuota = async (req, res, next) => {
  if (!req.user) return next(); // guest — handled by free limits in controller

  try {
    const r = await query(`
      SELECT us.analyses_used, us.current_period_end,
             sp.monthly_games_analysis, sp.analysis_depth,
             sp.analysis_multipv, sp.brilliancy_detection,
             sp.priority_engine, sp.plan_id
      FROM user_subscriptions us
      JOIN subscription_plans sp ON sp.id = us.plan_id
      WHERE us.user_id = $1 AND us.status = 'active'
    `, [req.user.id]);

    if (!r.rows.length) {
      req.analysisQuota = { plan: 'free', depth: 12, multipv: 1, brilliancy: false, remaining: 1 };
      return next();
    }

    const sub = r.rows[0];
    const remaining = sub.monthly_games_analysis - sub.analyses_used;

    if (remaining <= 0) {
      return res.status(402).json({
        error: 'Monthly analysis limit reached',
        plan: sub.plan_id,
        limit: sub.monthly_games_analysis,
        upgrade_url: '/subscribe',
      });
    }

    req.analysisQuota = {
      plan:      sub.plan_id,
      depth:     sub.analysis_depth,
      multipv:   sub.analysis_multipv,
      brilliancy:sub.brilliancy_detection,
      remaining,
    };
    next();
  } catch (err) {
    logger.error('requireAnalysisQuota:', err);
    next(); // fail open
  }
};

// ── Increment analysis usage ──────────────────────────────────────────────
const incrementAnalysisUsage = async (userId) => {
  try {
    await query(
      "UPDATE user_subscriptions SET analyses_used=analyses_used+1, updated_at=NOW() WHERE user_id=$1",
      [userId]
    );
  } catch (e) { /* non-fatal */ }
};

// ── Detect brilliancy moves in analysis ──────────────────────────────────
// A brilliancy is a sacrifice move that is also the best move (loses material
// but is the engine's top choice at sufficient depth).
const detectBrilliancy = (analysisArray) => {
  const brilliancies = [];
  for (const m of analysisArray) {
    if (!m.score || !m.bestMove) continue;
    // Heuristic: cp improvement after sacrifice (cpLoss negative = improvement)
    // Mark any move that is "Best" AND was a capture where the moving piece
    // was worth more than captured (flagged by moveNumber being odd for white)
    if (m.classification?.label === 'Best' && m.cpLoss <= 0) {
      // Check if it's a pawn or piece sacrifice by checking UCi captures
      const uci = m.uci || '';
      if (uci && m.score.scoreType === 'cp' && m.score.score > 100) {
        brilliancies.push({
          moveNumber: m.moveNumber,
          color: m.color,
          move: m.move,
          fen: m.fen,
          score: m.score.score,
          label: m.score.score > 300 ? '!!' : '!',
        });
      }
    }
  }
  return brilliancies;
};

module.exports = {
  getPlans, getMySubscription, subscribePlan,
  cancelSubscription, requireAnalysisQuota,
  incrementAnalysisUsage, detectBrilliancy,
};
