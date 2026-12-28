const crypto = require('crypto')
const jwt = require('jsonwebtoken')
const { randomUUID } = require('crypto')
const { createCsrfToken } = require('../middleware/csrf')
const { ACCESS_TOKEN_MAX_AGE_SECONDS } = require('../config/auth')

const MFA_CHALLENGE_COOKIE = 'adminMfaChallengeToken'

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex')

const createSessionId = () => randomUUID()

const createRefreshTokenValue = () => crypto.randomBytes(32).toString('base64url')

const signAccessToken = (userId, sessionId, expiresInSeconds = ACCESS_TOKEN_MAX_AGE_SECONDS, role) => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET environment variable is missing')
  }
  return jwt.sign(
    { id: userId, sessionId, ...(role ? { role } : {}), type: 'access' },
    process.env.JWT_SECRET,
    { expiresIn: Math.max(1, Math.min(ACCESS_TOKEN_MAX_AGE_SECONDS, Math.floor(expiresInSeconds))) }
  )
}

const signRefreshToken = (userId, sessionId, rememberMe = false) => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET environment variable is missing')
  }
  return jwt.sign(
    { id: userId, sessionId, type: 'refresh', jti: randomUUID(), rememberMe },
    process.env.JWT_SECRET
  )
}

const getAuthCookieOptions = () => {
  const isProd = process.env.NODE_ENV === 'production'
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/',
  }
}

const setAccessTokenCookie = (res, accessToken, sessionExpiresAt) => {
  const cookieOptions = getAuthCookieOptions()
  const remainingMs = Date.parse(sessionExpiresAt) - Date.now()
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    throw new Error('Cannot set authentication cookies for an expired session.')
  }
  res.cookie('accessToken', accessToken, {
    ...cookieOptions,
    maxAge: Math.min(ACCESS_TOKEN_MAX_AGE_SECONDS * 1000, remainingMs),
  })
  return cookieOptions
}

const setAuthCookies = (res, accessToken, refreshToken, csrfToken, sessionExpiresAt, persistentLogin = true) => {
  const cookieOptions = setAccessTokenCookie(res, accessToken, sessionExpiresAt)

  const remainingMs = Date.parse(sessionExpiresAt) - Date.now()
  res.cookie('refreshToken', refreshToken, persistentLogin
    ? { ...cookieOptions, maxAge: remainingMs }
    : cookieOptions)

  const isProd = process.env.NODE_ENV === 'production'
  const csrf = csrfToken || createCsrfToken()
  res.cookie('csrfToken', csrf, {
    httpOnly: false, // Accessible to JavaScript for double-submit header
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/',
    ...(persistentLogin ? { maxAge: remainingMs } : {}),
  })

  res.setHeader('X-CSRF-Token', csrf)
}

const setMfaChallengeCookie = (res, challengeToken, expiresAt) => {
  const remainingMs = Date.parse(expiresAt) - Date.now()
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    throw new Error('Cannot set an expired MFA challenge cookie.')
  }
  const isProd = process.env.NODE_ENV === 'production'
  res.cookie(MFA_CHALLENGE_COOKIE, challengeToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/',
    maxAge: remainingMs,
  })
}

const getCookieClearOptions = () => {
  const isProd = process.env.NODE_ENV === 'production'
  return {
    path: '/',
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
  }
}

const clearSessionCookies = (res) => {
  const clearOptions = getCookieClearOptions()
  res.clearCookie('accessToken', clearOptions)
  res.clearCookie('refreshToken', clearOptions)
}

const clearMfaChallengeCookie = (res) => {
  res.clearCookie(MFA_CHALLENGE_COOKIE, getCookieClearOptions())
}

const clearAuthCookies = (res) => {
  const clearOptions = getCookieClearOptions()
  clearSessionCookies(res)
  res.clearCookie('csrfToken', clearOptions)
  clearMfaChallengeCookie(res)
}

module.exports = {
  ACCESS_TOKEN_MAX_AGE_SECONDS,
  hashToken,
  createSessionId,
  createRefreshTokenValue,
  signAccessToken,
  signRefreshToken,
  setAuthCookies,
  setAccessTokenCookie,
  setMfaChallengeCookie,
  clearSessionCookies,
  clearMfaChallengeCookie,
  clearAuthCookies,
}
