-- Chess Platform Database Schema
-- Run: psql -U chess_user -d chess_platform -f schema.sql

-- Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- ===================== USERS =====================
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  username VARCHAR(20) UNIQUE NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(20) DEFAULT 'user' CHECK (role IN ('user', 'moderator', 'admin')),
  
  -- Ratings
  rating_rapid INTEGER DEFAULT 1200 CHECK (rating_rapid >= 100 AND rating_rapid <= 3500),
  rating_blitz INTEGER DEFAULT 1200 CHECK (rating_blitz >= 100 AND rating_blitz <= 3500),
  rating_bullet INTEGER DEFAULT 1200 CHECK (rating_bullet >= 100 AND rating_bullet <= 3500),
  rating_puzzle INTEGER DEFAULT 1500 CHECK (rating_puzzle >= 100 AND rating_puzzle <= 3500),
  rating_rapid_deviation FLOAT DEFAULT 350,
  rating_blitz_deviation FLOAT DEFAULT 350,
  rating_bullet_deviation FLOAT DEFAULT 350,
  
  -- Profile
  avatar VARCHAR(500),
  bio TEXT,
  country VARCHAR(10),
  
  -- Stats
  puzzle_streak INTEGER DEFAULT 0,
  max_puzzle_streak INTEGER DEFAULT 0,
  
  -- Security
  is_banned BOOLEAN DEFAULT FALSE,
  ban_reason TEXT,
  failed_login_attempts INTEGER DEFAULT 0,
  email_verified BOOLEAN DEFAULT FALSE,
  verification_token VARCHAR(255),
  
  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW(),
  last_seen TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_rating_rapid ON users(rating_rapid DESC);
CREATE INDEX IF NOT EXISTS idx_users_rating_blitz ON users(rating_blitz DESC);
CREATE INDEX IF NOT EXISTS idx_users_rating_bullet ON users(rating_bullet DESC);
CREATE INDEX IF NOT EXISTS idx_users_rating_puzzle ON users(rating_puzzle DESC);
CREATE INDEX IF NOT EXISTS idx_users_username_trgm ON users USING gin(username gin_trgm_ops);

-- ===================== GAMES =====================
CREATE TABLE IF NOT EXISTS games (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  white_player_id UUID REFERENCES users(id) ON DELETE SET NULL,
  black_player_id UUID REFERENCES users(id) ON DELETE SET NULL,
  
  -- Time control
  time_control VARCHAR(30) NOT NULL DEFAULT 'blitz_5',
  initial_time INTEGER NOT NULL DEFAULT 300,
  increment INTEGER DEFAULT 0,
  
  -- Game state
  status VARCHAR(20) DEFAULT 'waiting' CHECK (status IN ('waiting', 'active', 'completed', 'aborted')),
  fen TEXT NOT NULL DEFAULT 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  pgn TEXT DEFAULT '',
  result VARCHAR(10) CHECK (result IN ('white', 'black', 'draw', NULL)),
  end_reason VARCHAR(50),
  
  -- Opening
  opening_name VARCHAR(200),
  opening_eco VARCHAR(10),
  
  -- Clocks
  white_time_remaining INTEGER,
  black_time_remaining INTEGER,
  
  -- Stats
  move_count INTEGER DEFAULT 0,
  
  -- Tournament
  tournament_id UUID,
  
  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_games_white ON games(white_player_id);
CREATE INDEX IF NOT EXISTS idx_games_black ON games(black_player_id);
CREATE INDEX IF NOT EXISTS idx_games_status ON games(status);
CREATE INDEX IF NOT EXISTS idx_games_created ON games(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_games_tournament ON games(tournament_id);

-- ===================== MOVES =====================
CREATE TABLE IF NOT EXISTS moves (
  id BIGSERIAL PRIMARY KEY,
  game_id UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  move_number INTEGER NOT NULL,
  color CHAR(1) NOT NULL CHECK (color IN ('w', 'b')),
  san VARCHAR(20) NOT NULL,
  uci VARCHAR(10),
  fen_after TEXT,
  time_spent INTEGER DEFAULT 0,
  clock_after INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_moves_game ON moves(game_id, move_number);

-- ===================== PUZZLES =====================
CREATE TABLE IF NOT EXISTS puzzles (
  id VARCHAR(10) PRIMARY KEY,
  fen TEXT NOT NULL,
  solution_moves TEXT NOT NULL,
  rating INTEGER NOT NULL DEFAULT 1500,
  rating_deviation FLOAT DEFAULT 200,
  popularity INTEGER DEFAULT 0,
  themes TEXT DEFAULT '',
  game_url VARCHAR(500),
  opening_tags TEXT,
  
  -- Stats
  attempts INTEGER DEFAULT 0,
  solves INTEGER DEFAULT 0,
  
  -- Metadata
  is_active BOOLEAN DEFAULT TRUE,
  source VARCHAR(50) DEFAULT 'lichess',
  
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_puzzles_rating ON puzzles(rating);
CREATE INDEX IF NOT EXISTS idx_puzzles_themes ON puzzles USING gin(themes gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_puzzles_active ON puzzles(is_active) WHERE is_active = TRUE;

-- ===================== PUZZLE ATTEMPTS =====================
CREATE TABLE IF NOT EXISTS puzzle_attempts (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  puzzle_id VARCHAR(10) NOT NULL REFERENCES puzzles(id) ON DELETE CASCADE,
  solved BOOLEAN NOT NULL,
  time_spent INTEGER,
  moves_played TEXT,
  rating_before INTEGER,
  rating_after INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_puzzle_attempts_user ON puzzle_attempts(user_id);
CREATE INDEX IF NOT EXISTS idx_puzzle_attempts_puzzle ON puzzle_attempts(puzzle_id);
CREATE INDEX IF NOT EXISTS idx_puzzle_attempts_created ON puzzle_attempts(created_at DESC);

-- ===================== PUZZLE RUSH SCORES =====================
CREATE TABLE IF NOT EXISTS puzzle_rush_scores (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score INTEGER NOT NULL DEFAULT 0,
  puzzles_attempted INTEGER DEFAULT 0,
  duration_seconds INTEGER DEFAULT 180,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rush_scores_user ON puzzle_rush_scores(user_id);
CREATE INDEX IF NOT EXISTS idx_rush_scores_score ON puzzle_rush_scores(score DESC);

-- ===================== TOURNAMENTS =====================
CREATE TABLE IF NOT EXISTS tournaments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(200) NOT NULL,
  type VARCHAR(20) NOT NULL CHECK (type IN ('arena', 'swiss')),
  time_control VARCHAR(30) NOT NULL DEFAULT 'blitz_5',
  rounds INTEGER DEFAULT 7,
  current_round INTEGER DEFAULT 0,
  
  status VARCHAR(20) DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'active', 'completed', 'cancelled')),
  
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ,
  
  max_players INTEGER DEFAULT 50,
  min_rating INTEGER DEFAULT 0,
  max_rating INTEGER DEFAULT 3000,
  
  description TEXT,
  prize_pool JSONB,
  
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tournaments_status ON tournaments(status);
CREATE INDEX IF NOT EXISTS idx_tournaments_start ON tournaments(start_time);

-- ===================== TOURNAMENT PLAYERS =====================
CREATE TABLE IF NOT EXISTS tournament_players (
  tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score FLOAT DEFAULT 0,
  buchholz FLOAT DEFAULT 0,
  tiebreak FLOAT DEFAULT 0,
  games_played INTEGER DEFAULT 0,
  wins INTEGER DEFAULT 0,
  draws INTEGER DEFAULT 0,
  losses INTEGER DEFAULT 0,
  joined_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (tournament_id, user_id)
);

-- ===================== TOURNAMENT GAMES =====================
CREATE TABLE IF NOT EXISTS tournament_games (
  id BIGSERIAL PRIMARY KEY,
  tournament_id UUID NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  game_id UUID REFERENCES games(id),
  round INTEGER NOT NULL,
  board_number INTEGER,
  white_player_id UUID NOT NULL REFERENCES users(id),
  black_player_id UUID NOT NULL REFERENCES users(id),
  result VARCHAR(10),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ===================== RATING HISTORY =====================
CREATE TABLE IF NOT EXISTS rating_history (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating_before INTEGER NOT NULL,
  rating_after INTEGER NOT NULL,
  game_id UUID REFERENCES games(id),
  time_control_type VARCHAR(20) NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rating_history_user ON rating_history(user_id, created_at DESC);

-- ===================== BLOG POSTS =====================
CREATE TABLE IF NOT EXISTS blog_posts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title VARCHAR(500) NOT NULL,
  slug VARCHAR(600) UNIQUE NOT NULL,
  content TEXT NOT NULL,
  excerpt TEXT,
  category VARCHAR(50) DEFAULT 'general',
  tags JSONB DEFAULT '[]',
  author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  published BOOLEAN DEFAULT FALSE,
  view_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blog_posts_slug ON blog_posts(slug);
CREATE INDEX IF NOT EXISTS idx_blog_posts_published ON blog_posts(published, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_blog_posts_category ON blog_posts(category);

-- ===================== BLOG COMMENTS =====================
CREATE TABLE IF NOT EXISTS blog_comments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  post_id UUID NOT NULL REFERENCES blog_posts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  is_deleted BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blog_comments_post ON blog_comments(post_id, created_at);

-- ===================== LEADERBOARD SNAPSHOTS =====================
CREATE TABLE IF NOT EXISTS leaderboard_snapshots (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating_type VARCHAR(20) NOT NULL,
  rating INTEGER NOT NULL,
  rank INTEGER NOT NULL,
  snapshot_date DATE NOT NULL DEFAULT CURRENT_DATE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_leaderboard_unique ON leaderboard_snapshots(user_id, rating_type, snapshot_date);

-- ===================== SEED DATA =====================

-- Admin user (password: admin123)
INSERT INTO users (id, username, email, password_hash, role, rating_rapid, rating_blitz, rating_bullet, rating_puzzle)
VALUES (
  uuid_generate_v4(),
  'admin',
  'admin@chesspro.com',
  '$2a$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewLiE0qN6CVpzCJi',
  'admin',
  2000, 2100, 1950, 2200
) ON CONFLICT (username) DO NOTHING;

-- Sample blog posts
INSERT INTO blog_posts (id, title, slug, content, excerpt, category, published, author_id)
SELECT 
  uuid_generate_v4(),
  'Welcome to ChessPro - The Ultimate Chess Platform',
  'welcome-to-chesspro',
  '# Welcome to ChessPro

ChessPro is the world''s most advanced open-source chess platform, powered by over 2 million puzzles from the Lichess database.

## Features

- **Real-time multiplayer** chess with WebSocket synchronization
- **2+ million puzzles** from Lichess''s open database  
- **Stockfish analysis** for deep game analysis
- **Tournaments** - Arena and Swiss formats
- **Puzzle Rush** - Solve as many puzzles as possible in 3 minutes
- **Beautiful UI** designed for the modern web

## Getting Started

Create an account, find a match, and start playing!',
  'Welcome to ChessPro - the world''s most advanced chess platform with 2+ million puzzles!',
  'announcements',
  true,
  u.id
FROM users u WHERE u.username = 'admin'
ON CONFLICT (slug) DO NOTHING;

-- ── Stockfish computer player (sentinel user, never logs in) ───────────────
INSERT INTO users (
  id, username, email, password_hash, role,
  rating_rapid, rating_blitz, rating_bullet, rating_puzzle,
  is_banned, email_verified, created_at, last_seen
) VALUES (
  '00000000-0000-0000-0000-000000000001',
  'Stockfish',
  'stockfish@chessPro.internal',
  '$STOCKFISH_INTERNAL_ACCOUNT$',
  'user',
  3000, 3000, 3000, 3000,
  false, true, NOW(), NOW()
) ON CONFLICT (id) DO NOTHING;

-- ═══════════════════════════════════════════════════════════════
--  COACHES
-- ═══════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS coaches (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  display_name      VARCHAR(100) NOT NULL,
  tagline           VARCHAR(200),
  bio               TEXT,
  specialties       TEXT[],               -- e.g. {'openings','endgames','tactics'}
  languages         TEXT[],               -- e.g. {'English','Hindi'}
  fide_rating       INT,
  fide_title        VARCHAR(10),          -- CM, FM, IM, GM, WGM, etc.
  hourly_rate       NUMERIC(10,2) NOT NULL DEFAULT 20.00,
  currency          VARCHAR(3)    NOT NULL DEFAULT 'USD',
  timezone          VARCHAR(50)   NOT NULL DEFAULT 'UTC',
  avatar            TEXT,
  intro_video_url   TEXT,
  is_verified       BOOLEAN NOT NULL DEFAULT false,
  is_active         BOOLEAN NOT NULL DEFAULT true,
  total_sessions    INT     NOT NULL DEFAULT 0,
  total_students    INT     NOT NULL DEFAULT 0,
  avg_rating        NUMERIC(3,2)  DEFAULT NULL,
  rating_count      INT     NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE(user_id)
);

CREATE INDEX IF NOT EXISTS idx_coaches_active       ON coaches(is_active, is_verified);
CREATE INDEX IF NOT EXISTS idx_coaches_hourly_rate  ON coaches(hourly_rate);
CREATE INDEX IF NOT EXISTS idx_coaches_fide_rating  ON coaches(fide_rating DESC NULLS LAST);

-- ── Coach availability slots ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS coach_availability (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  coach_id    UUID NOT NULL REFERENCES coaches(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), -- 0=Sun
  start_time  TIME NOT NULL,
  end_time    TIME NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_avail_coach ON coach_availability(coach_id, day_of_week);

-- ── Coaching sessions (bookings) ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS coaching_sessions (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  coach_id        UUID NOT NULL REFERENCES coaches(id),
  student_id      UUID NOT NULL REFERENCES users(id),
  scheduled_at    TIMESTAMPTZ NOT NULL,
  duration_mins   INT  NOT NULL DEFAULT 60,
  topic           VARCHAR(200),
  notes           TEXT,
  meeting_link    TEXT,
  status          VARCHAR(20) NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','confirmed','completed','cancelled','no_show')),
  amount_paid     NUMERIC(10,2),
  currency        VARCHAR(3) DEFAULT 'USD',
  payment_status  VARCHAR(20) DEFAULT 'unpaid'
                  CHECK (payment_status IN ('unpaid','paid','refunded')),
  stripe_payment_intent TEXT,
  coach_notes     TEXT,
  student_review  TEXT,
  student_rating  SMALLINT CHECK (student_rating BETWEEN 1 AND 5),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_coach   ON coaching_sessions(coach_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_sessions_student ON coaching_sessions(student_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_sessions_status  ON coaching_sessions(status);

-- ═══════════════════════════════════════════════════════════════
--  SUBSCRIPTIONS / PREMIUM
-- ═══════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS subscription_plans (
  id          VARCHAR(30) PRIMARY KEY,          -- 'free','premium','elite'
  name        VARCHAR(50)  NOT NULL,
  price_month NUMERIC(8,2) NOT NULL DEFAULT 0,
  price_year  NUMERIC(8,2) NOT NULL DEFAULT 0,
  features    JSONB        NOT NULL DEFAULT '[]',
  analysis_depth    INT    NOT NULL DEFAULT 14,  -- Stockfish depth
  analysis_multipv  INT    NOT NULL DEFAULT 1,
  monthly_games_analysis INT NOT NULL DEFAULT 5,
  brilliancy_detection BOOLEAN NOT NULL DEFAULT false,
  coach_discount_pct   INT NOT NULL DEFAULT 0,
  priority_engine      BOOLEAN NOT NULL DEFAULT false,
  is_active   BOOLEAN NOT NULL DEFAULT true
);

INSERT INTO subscription_plans VALUES
  ('free',    'Free',    0,     0,
   '["10 puzzles/day","Basic game archive","1 game analysis/month","Play vs Computer"]',
   12, 1, 1, false, 0, false, true),
  ('premium', 'Premium', 9.99,  79.99,
   '["Unlimited puzzles","Full game archive","20 game analyses/month","Brilliancy detection","Accuracy score","Priority engine","10% coach discount"]',
   20, 3, 20, true, 10, true, true),
  ('elite',   'Elite',   24.99, 199.99,
   '["Everything in Premium","Unlimited analyses","Full engine analysis","15% coach discount","Early access features","Direct Stockfish API"]',
   28, 5, 9999, true, 15, true, true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS user_subscriptions (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id         VARCHAR(30) NOT NULL REFERENCES subscription_plans(id),
  status          VARCHAR(20) NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active','cancelled','expired','trialing')),
  billing_cycle   VARCHAR(10) NOT NULL DEFAULT 'monthly',
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end   TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '1 month'),
  stripe_subscription_id TEXT,
  stripe_customer_id     TEXT,
  cancel_at_period_end   BOOLEAN NOT NULL DEFAULT false,
  analyses_used   INT NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id)
);
CREATE INDEX IF NOT EXISTS idx_subs_user ON user_subscriptions(user_id, status);

-- Ensure every existing user gets a free plan row
INSERT INTO user_subscriptions (user_id, plan_id, status)
SELECT id, 'free', 'active' FROM users
ON CONFLICT (user_id) DO NOTHING;

-- Add subscription_id column to users for quick join
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_plan VARCHAR(30) DEFAULT 'free';

-- ═══════════════════════════════════════════════════════════════
--  ANALYSIS LOG (tracks usage for plan limits)
-- ═══════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS analysis_log (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID NOT NULL REFERENCES users(id),
  game_id     UUID,
  depth_used  INT,
  brilliancy  JSONB,   -- null or { move, fen, classification }
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_analysis_log_user ON analysis_log(user_id, created_at DESC);
