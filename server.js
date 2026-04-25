require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');

const { connectDB } = require('./config/database');
const { connectRedis } = require('./config/redis');
const logger = require('./utils/logger');

// Routes
const authRoutes       = require('./routes/auth');
const gameRoutes       = require('./routes/games');
const puzzleRoutes     = require('./routes/puzzles');
const tournamentRoutes = require('./routes/tournaments');
const userRoutes       = require('./routes/users');
const blogRoutes       = require('./routes/blogs');
const adminRoutes      = require('./routes/admin');
const leaderboardRoutes= require('./routes/leaderboard');
const analysisRoutes   = require('./routes/analysis');
const computerRoutes      = require('./routes/computer');
const coachRoutes         = require('./routes/coaches');
const subscriptionRoutes  = require('./routes/subscriptions');

// Engine pool — manages all Stockfish worker processes
const enginePool = require('./engine/EnginePool');

// Socket handlers
const { initializeSocket } = require('./socket');

const app = express();
const server = http.createServer(app);

// Socket.io setup
const io = new Server(server, {
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    methods: ['GET', 'POST'],
    credentials: true
  },
  transports: ['websocket', 'polling']
});

// Middleware
app.use(helmet({ contentSecurityPolicy: false }));
app.use(compression());
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(morgan('combined', { stream: { write: msg => logger.info(msg.trim()) } }));

// Rate limiting
const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW || '15') * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX || '100'),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' }
});
app.use('/api/', limiter);

// Health check (enhanced with engine stats)
app.get('/health', (req, res) => {
  res.json({
    status:      'ok',
    timestamp:   new Date().toISOString(),
    version:     '1.0.0',
    service:     'chess-platform-api',
    engine:      enginePool.stats,
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/games', gameRoutes);
app.use('/api/puzzles', puzzleRoutes);
app.use('/api/tournaments', tournamentRoutes);
app.use('/api/users', userRoutes);
app.use('/api/blogs', blogRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/leaderboard', leaderboardRoutes);
app.use('/api/analysis', analysisRoutes);
app.use('/api/computer',      computerRoutes);
app.use('/api/coaches',       coachRoutes);
app.use('/api/subscriptions', subscriptionRoutes);

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Global error handler
app.use((err, req, res, next) => {
  logger.error('Unhandled error:', err);
  res.status(err.status || 500).json({ 
    error: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message 
  });
});

// Initialize socket
initializeSocket(io);

// Start server
async function startServer() {
  try {
    await connectDB();
    logger.info('✅ PostgreSQL connected');
    
    await connectRedis();
    logger.info('✅ Redis connected');

    // Start the Stockfish engine pool (non-blocking — logs warnings if unavailable)
    enginePool.start().catch(err =>
      logger.warn('⚠️  Engine pool startup warning:', err.message)
    );

    const PORT = process.env.PORT || 3001;
    server.listen(PORT, '0.0.0.0', () => {
      logger.info(`🚀 Chess Platform API running on port ${PORT}`);
      logger.info(`🌐 Environment: ${process.env.NODE_ENV}`);
    });
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Graceful shutdown
const shutdown = async (signal) => {
  logger.info(`${signal} received — shutting down gracefully`);
  enginePool.shutdown();
  server.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));

startServer();

module.exports = { app, io };
