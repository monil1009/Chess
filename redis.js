const Redis = require('ioredis');
const logger = require('../utils/logger');

let redisClient;

const connectRedis = async () => {
  redisClient = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
    password: process.env.REDIS_PASSWORD || undefined,
    retryStrategy: (times) => {
      const delay = Math.min(times * 50, 2000);
      return delay;
    },
    lazyConnect: false,
  });

  redisClient.on('error', (err) => {
    logger.error('Redis client error:', err);
  });

  redisClient.on('connect', () => {
    logger.info('Redis client connected');
  });

  await redisClient.ping();
  return redisClient;
};

const getRedis = () => {
  if (!redisClient) throw new Error('Redis not initialized');
  return redisClient;
};

// Cache helpers
const cache = {
  get: async (key) => {
    try {
      const val = await getRedis().get(key);
      return val ? JSON.parse(val) : null;
    } catch { return null; }
  },
  set: async (key, value, ttlSeconds = 300) => {
    try {
      await getRedis().setex(key, ttlSeconds, JSON.stringify(value));
    } catch (e) { logger.error('Cache set error:', e); }
  },
  del: async (key) => {
    try {
      await getRedis().del(key);
    } catch (e) { logger.error('Cache del error:', e); }
  },
  exists: async (key) => {
    try {
      return await getRedis().exists(key);
    } catch { return false; }
  }
};

// Matchmaking queue helpers
const matchmaking = {
  addToQueue: async (userId, timeControl, rating) => {
    const member = JSON.stringify({ userId, rating, timestamp: Date.now() });
    await getRedis().zadd(`queue:${timeControl}`, rating, member);
    await getRedis().expire(`queue:${timeControl}`, 120);
  },
  removeFromQueue: async (userId, timeControl) => {
    const members = await getRedis().zrange(`queue:${timeControl}`, 0, -1);
    for (const member of members) {
      try {
        const data = JSON.parse(member);
        if (data.userId === userId) {
          await getRedis().zrem(`queue:${timeControl}`, member);
          break;
        }
      } catch {}
    }
  },
  findMatch: async (userId, timeControl, rating, ratingRange = 200) => {
    const min = rating - ratingRange;
    const max = rating + ratingRange;
    const members = await getRedis().zrangebyscore(`queue:${timeControl}`, min, max);
    for (const member of members) {
      try {
        const data = JSON.parse(member);
        if (data.userId !== userId) return data;
      } catch {}
    }
    return null;
  }
};

module.exports = { connectRedis, getRedis, cache, matchmaking };
