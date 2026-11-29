const { rateLimit, ipKeyGenerator } = require('express-rate-limit')

const API_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000
const { MemoryStore } = require('express-rate-limit')
const authenticatedUserKey = (req, res) => {
  const userId = req.user?.id || req.user?._id
  return userId ? `user:${String(userId)}` : ipKeyGenerator(req, res)
}
let RedisStore = null
let redisClient = null
let redisStore = null
let memoryStore = new MemoryStore()

if (process.env.REDIS_URL) {
  try {
    const RedisStoreModule = require('rate-limit-redis')
    RedisStore = RedisStoreModule.default || RedisStoreModule
    const { createClient } = require('redis')
    redisClient = createClient({
      url: process.env.REDIS_URL,
    })
    redisClient.on('error', (err) => {
      console.warn('[rate-limit] Redis unavailable; using local fallback:', err.message)
      redisStore = null
    })
    redisClient.on('ready', () => {
      redisStore = new RedisStore({
        sendCommand: (...command) => redisClient.sendCommand(command),
      })
      console.info('[rate-limit] Redis shared store connected')
    })
    redisClient.connect().catch((err) => {
      console.warn('⚠️ Redis rate limit connection error:', err.message)
    })
  } catch (err) {
    console.warn('Redis not configured, using memory rate limiting')
  }
}

/**
 * Sliding window rate limiter factory
 */
const createLimiter = ({ windowMs, max, message, keyGenerator }) => {
  const fallbackStore = memoryStore
  const dualStore = {
    init(options) {
      if (fallbackStore.init) fallbackStore.init(options)
      redisStore?.init?.(options)
    },
    async increment(key) {
      if (redisClient?.isReady && redisStore) {
        try {
          return await redisStore.increment(key)
        } catch (err) {
          console.warn('[rate-limit] Redis increment failed; using local fallback:', err.message)
          redisStore = null
        }
      }
      return fallbackStore.increment(key)
    },
    async decrement(key) {
      if (redisClient?.isReady && redisStore) {
        try {
          await redisStore.decrement(key)
          return
        } catch {}
      }
      await fallbackStore.decrement(key)
    },
    async resetKey(key) {
      if (redisClient?.isReady && redisStore) {
        try {
          await redisStore.resetKey(key)
          return
        } catch {}
      }
      await fallbackStore.resetKey(key)
    },
  }
  return rateLimit({
    store: dualStore,
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator,
    handler: (req, res) => {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)))
      res.status(429).json({
        success: false,
        message: message || 'Too many requests. Please try again later.',
        retryAfter: Math.ceil(windowMs / 1000),
      })
    },
  })
}

// ── Specific Rate Limiters ──────────────────────────────────────────

/**
 * Login rate limiter: 5 attempts per 15 mins per IP and email
 */
const loginLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Too many login attempts. Please try again after 15 minutes.',
  keyGenerator: (req, res) => {
    const email = req.body?.email ? String(req.body.email).toLowerCase().trim() : ''
    const ip = ipKeyGenerator(req, res)
    return `login:${ip}:${email}`
  },
})

/**
 * Registration rate limiter: 3 attempts per hour in prod, 50 in dev
 */
const registerLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: process.env.NODE_ENV === 'production' ? 5 : 50,
  message: 'Too many registration attempts. Please try again in an hour.',
})

/**
 * Password reset rate limiter
 */
const passwordResetLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: process.env.NODE_ENV === 'production' ? 5 : 50,
  message: 'Too many password reset attempts. Please try again in an hour.',
})

const adminMfaLimiter = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Too many verification attempts. Please try again after 15 minutes.',
  keyGenerator: (req, res) => `admin_mfa:${ipKeyGenerator(req, res)}`,
})

/**
 * Token refresh rate limiter: 30 attempts per 5 minutes
 */
const refreshLimiter = createLimiter({
  windowMs: 5 * 60 * 1000,
  max: 30,
  message: 'Too many token refresh attempts. Please slow down.',
})

/**
 * Read endpoints are refreshed by multiple dashboard widgets and browser tabs.
 * Keep those requests from exhausting the stricter write-request budget.
 */
const apiReadLimiter = createLimiter({
  windowMs: API_RATE_LIMIT_WINDOW_MS,
  max: 1000,
  message: 'API rate limit exceeded. Please slow down.',
  keyGenerator: (req, res) => `api:read:${authenticatedUserKey(req, res)}`,
})

const apiWriteLimiter = createLimiter({
  windowMs: API_RATE_LIMIT_WINDOW_MS,
  max: 200,
  message: 'API rate limit exceeded. Please slow down.',
  keyGenerator: (req, res) => `api:write:${authenticatedUserKey(req, res)}`,
})

const apiLimiter = (req, res, next) => {
  const limiter = req.method === 'GET' ? apiReadLimiter : apiWriteLimiter
  return limiter(req, res, next)
}

/**
 * Test submission rate limiter: 15 submissions per 15 minutes per user.
 * More generous than the general limiter so a normal test-taking session
 * (load questions → submit → review) never triggers it.
 */
const testSubmitLimiter = createLimiter({
  windowMs: API_RATE_LIMIT_WINDOW_MS,
  max: 15,
  message: 'Too many test submissions. Please wait a moment before trying again.',
  keyGenerator: (req, res) => {
    // Key by user ID when authenticated, fall back to an IPv6-safe IP key
    const userId = req.user?.id || req.user?._id
    const ip = ipKeyGenerator(req, res)
    return userId ? `test_submit:${userId}` : `test_submit:ip:${ip}`
  },
})

/**
 * File upload rate limiter: 20 uploads per hour in prod, 100 in dev
 */
const uploadLimiter = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: process.env.NODE_ENV === 'production' ? 20 : 100,
  message: 'Upload limit exceeded. Please try again later.',
})

module.exports = {
  loginLimiter,
  registerLimiter,
  passwordResetLimiter,
  adminMfaLimiter,
  refreshLimiter,
  apiLimiter,
  testSubmitLimiter,
  API_RATE_LIMIT_WINDOW_MS,
  uploadLimiter,
  createLimiter,
  getRedisStatus: () => {
    if (!process.env.REDIS_URL) return { status: 'unavailable', reason: 'Redis is not configured' }
    return redisClient?.isReady
      ? { status: 'running' }
      : { status: 'unknown', reason: 'Redis is configured but not connected' }
  },
}
