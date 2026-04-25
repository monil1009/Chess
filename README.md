# ♟ ChessPro — Full-Stack Chess Platform

A production-ready, Lichess-inspired chess platform with **Stockfish 17** engine integration, **coach marketplace**, and **premium subscriptions**.

## Quick Start

```bash
git clone <your-repo>
cd chess-platform
docker compose up --build
```

Open → **http://localhost**  
Admin login → `admin` / `admin123`

---

## Features

### 🎮 Play
- **Live multiplayer** — WebSocket real-time games, ELO rating system
- **vs Computer** — Stockfish 17 at 6 difficulty levels (Beginner → Master)
- Bullet, Blitz, Rapid, Classical time controls
- Puzzle Rush — 3 minute timed puzzle blitz
- 2M+ Lichess puzzles with Glicko rating

### 🎓 Coaching Marketplace
- Coaches register with FIDE title, specialties, hourly rate
- Learners browse and book sessions by specialty, price, rating
- Real availability calendar (per day-of-week time slots)
- Session booking → confirmation → review flow
- Premium plan discounts (10–15%) applied automatically

### 💎 Subscriptions & Premium Analysis
| Plan     | Price   | Analysis/mo | Depth | Brilliancy |
|----------|---------|-------------|-------|------------|
| Free     | $0      | 1           | 12    | ✗          |
| Premium  | $9.99   | 20          | 20    | ✓          |
| Elite    | $24.99  | Unlimited   | 28    | ✓          |

Premium analysis includes:
- Move classification (Best → Excellent → Good → Inaccuracy → Mistake → Blunder)
- Accuracy percentage per player
- Brilliancy detection (✨ !!)
- Multi-PV top-3 lines

### ⚡ Stockfish Engine Pool
- Downloads official Stockfish 17 binary at build time (no apt package needed)
- Pre-spawns N worker processes (default: 8, configure via `ENGINE_POOL_SIZE`)
- Lend/return pool — handles thousands of concurrent games
- Auto-restart on crash (up to 5 times)
- UCI protocol: uci → isready → position fen → go depth → bestmove

---

## Architecture

```
nginx (port 80)
  ├── /           → Next.js frontend (port 3000)
  └── /api/*      → Express backend  (port 3001)
        ├── PostgreSQL 16
        ├── Redis 7
        └── Stockfish 17 (process pool)
```

## API Routes

```
POST /api/auth/register|login|logout
GET  /api/auth/me

GET  /api/computer/difficulties
POST /api/computer/games          { timeControl, difficulty, playerColor }
POST /api/computer/games/:id/move { move }
POST /api/computer/games/:id/resign

GET  /api/coaches?specialty=&sort=
GET  /api/coaches/:id
POST /api/coaches/register        (coach self-registration)
PUT  /api/coaches/availability
POST /api/coaches/:id/book        { scheduled_at, duration_mins, topic }
GET  /api/coaches/sessions/mine
PATCH /api/coaches/sessions/:id
POST /api/coaches/sessions/:id/review

GET  /api/subscriptions/plans
GET  /api/subscriptions/mine
POST /api/subscriptions/subscribe  { planId, billing_cycle }
POST /api/subscriptions/cancel

POST /api/analysis/game            { pgn, gameId }  ← gated by subscription
GET  /api/analysis/eval?fen=
GET  /api/analysis/engine-status
```

## Environment Variables

```env
# backend/.env
DATABASE_URL=postgresql://chess_user:chess_password@postgres:5432/chess_platform
REDIS_URL=redis://redis:6379
JWT_SECRET=your-secret-here
STOCKFISH_PATH=/usr/local/bin/stockfish
ENGINE_POOL_SIZE=8
FRONTEND_URL=http://localhost:3000
NODE_ENV=production
```

## Puzzle Import (optional)

```bash
# Sample 1,000 puzzles
docker compose --profile import run puzzle-importer

# Full Lichess DB (2M+)
# Download from https://database.lichess.org/#puzzles
docker exec chess-backend node /app/puzzle-generator/import.js \
  --file=/tmp/lichess_db_puzzle.csv --limit=500000
```
