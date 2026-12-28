const jwt = require('jsonwebtoken')
const db = require('../services/dbService')
const { getSessionExpiresAt, sendSessionExpired } = require('../config/auth')
const { clearSessionCookies } = require('../utils/authHelpers')
const { isSuperAdminUser, hasAdminPrivileges } = require('../utils/adminRoles')
const SESSION_ACTIVITY_WRITE_INTERVAL_MS = 60 * 1000

const isAllowedAdminPasswordResetRequest = (req) => req.method === 'POST'
  && (
    (req.baseUrl === '/api/users' && req.path === '/reset-password')
    || (req.baseUrl === '/api/admin/security' && req.path === '/password')
  )

const rejectAdminPasswordResetRequired = (req, res) => {
  if (req.user?.role !== 'admin' || !req.user.mustResetPassword || isAllowedAdminPasswordResetRequest(req)) {
    return false
  }
  res.status(403).json({
    success: false,
    code: 'ADMIN_PASSWORD_RESET_REQUIRED',
    message: 'Change your administrator password before continuing.',
  })
  return true
}

const rejectExpiredSession = (res) => {
  clearSessionCookies(res)
  return sendSessionExpired(res)
}

/**
 * Authentication middleware
 * Verifies JWT from cookie or Bearer Authorization header
 */
const createProtect = ({ recordActivity = true } = {}) => async (req, res, next) => {
  let token = req.cookies?.accessToken

  if (!token && req.headers.authorization?.startsWith('Bearer ')) {
    token = req.headers.authorization.split(' ')[1]
  }

  if (!token) {
    return rejectExpiredSession(res)
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET)
    if (decoded.type !== 'access') {
      return res.status(401).json({ success: false, message: 'Invalid token type.' })
    }

    const session = decoded.sessionId ? await db.findSessionById(decoded.sessionId) : null
    if (!session || session.revoked_at || session.user_id !== decoded.id) {
      return rejectExpiredSession(res)
    }
    const user = await db.findUserById(decoded.id)

    if (!user || user.status === 'rejected' || user.status === 'suspended' || (user.role === 'student' && user.status === 'pending')) {
      return res.status(401).json({ success: false, message: 'User account not found or deactivated.' })
    }
    const policy = await db.getAuthSessionPolicy(db.getSessionPolicyRole(user))
    const sessionExpiresAt = getSessionExpiresAt(
      session,
      policy.inactivity_timeout_seconds,
      policy.max_lifetime_seconds,
    )
    if (!sessionExpiresAt || sessionExpiresAt <= Date.now()) {
      const expiredAt = new Date().toISOString()
      await db.revokeUserSession(user.id, decoded.sessionId, expiredAt)
      return rejectExpiredSession(res)
    }
    if (policy.mfa_required && session.mfa_verified !== true) {
      const revokedAt = new Date().toISOString()
      await db.revokeUserSession(user.id, decoded.sessionId, revokedAt)
      return rejectExpiredSession(res)
    }

    if (user.isLocked) {
      await db.revokeUserSessions(user.id)
      clearSessionCookies(res)
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_LOCKED',
        message: user.lockedReason || 'Your account access has been temporarily suspended by the Super Admin.',
        lockedAt: user.lockedAt,
      })
    }

    if (user.role === 'admin' && user.mustResetPassword && !isAllowedAdminPasswordResetRequest(req)) {
      return res.status(403).json({
        success: false,
        code: 'ADMIN_PASSWORD_RESET_REQUIRED',
        message: 'Change your administrator password before continuing.',
      })
    }

    delete user.password
    delete user.mhcetPassword

    const lastActivityAt = Date.parse(session.last_activity || session.created_at || session.login_at || '')
    const shouldRecordActivity = recordActivity && Date.now() - lastActivityAt >= SESSION_ACTIVITY_WRITE_INTERVAL_MS
    let nextSessionExpiresAt = sessionExpiresAt
    if (shouldRecordActivity) {
      const lastActivity = new Date().toISOString()
      nextSessionExpiresAt = getSessionExpiresAt({
        ...session,
        last_activity: lastActivity,
      }, policy.inactivity_timeout_seconds, policy.max_lifetime_seconds)
      const updatedSession = await db.updateSession(decoded.sessionId, {
        last_activity: lastActivity,
        expires_at: new Date(nextSessionExpiresAt).toISOString(),
      })
      if (!updatedSession) throw new Error('Unable to update authentication session activity.')
    }

    req.user = user
    req.sessionId = decoded.sessionId
    req.mfaVerified = session.mfa_verified === true
    req.sessionPolicy = policy
    req.sessionInactivityTimeoutSeconds = policy.inactivity_timeout_seconds
    req.sessionExpiresAt = new Date(nextSessionExpiresAt).toISOString()
    req.sessionAbsoluteExpiresAt = session.absolute_expires_at
    req.sessionPersistentLogin = policy.persistent_login && session.persistent_login === true
    req.accessTokenExpiresAt = new Date(decoded.exp * 1000).toISOString()
    return next()
  } catch (error) {
    if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) {
      return rejectExpiredSession(res)
    }
    return next(error)
  }
}

const protect = createProtect()
const protectWithoutActivity = createProtect({ recordActivity: false })

/**
 * Admin authorization middleware
 * Requires previous 'protect' middleware
 */
const adminOnly = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Authentication required.' })
  }

  if (req.mfaVerified !== true) {
    return res.status(403).json({ success: false, code: 'MFA_REQUIRED', message: 'Authenticator verification is required.' })
  }

  if (rejectAdminPasswordResetRequired(req, res)) return

  if (hasAdminPrivileges(req.user)) {
    return next()
  }

  return res.status(403).json({ success: false, message: 'Access denied: Admin privileges required.' })
}

/**
 * Super Admin authorization middleware
 * Requires previous 'protect' middleware
 */
const requireSuperAdmin = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Authentication required.' })
  }

  if (req.mfaVerified !== true) {
    return res.status(403).json({ success: false, code: 'MFA_REQUIRED', message: 'Authenticator verification is required.' })
  }

  if (rejectAdminPasswordResetRequired(req, res)) return

  if (isSuperAdminUser(req.user)) {
    return next()
  }

  return res.status(403).json({ success: false, message: 'Access denied: Super Admin privileges required.' })
}

/**
 * Optional authentication middleware
 * Attaches req.user if valid token exists, but does not reject anonymous users
 */
const optionalAuth = async (req, res, next) => {
  let token = req.cookies?.accessToken
  if (!token && req.headers.authorization?.startsWith('Bearer ')) {
    token = req.headers.authorization.split(' ')[1]
  }

  if (!token) {
    return next()
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET)
    if (decoded.type === 'access') {
      const session = decoded.sessionId ? await db.findSessionById(decoded.sessionId) : null
      if (!session || session.revoked_at || session.user_id !== decoded.id) {
        return next()
      }
      const user = await db.findUserById(decoded.id)
      if (user && !['rejected', 'suspended'].includes(user.status) && !(user.role === 'student' && user.status === 'pending')) {
        const policy = await db.getAuthSessionPolicy(db.getSessionPolicyRole(user))
        const sessionExpiresAt = getSessionExpiresAt(
          session,
          policy.inactivity_timeout_seconds,
          policy.max_lifetime_seconds,
        )
        if (!sessionExpiresAt || sessionExpiresAt <= Date.now() || (policy.mfa_required && session.mfa_verified !== true)) return next()
        delete user.password
        delete user.mhcetPassword
        req.user = user
        req.sessionId = decoded.sessionId
      }
    }
  } catch (error) {
    if (!['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) return next(error)
  }

  return next()
}

module.exports = { protect, protectWithoutActivity, adminOnly, requireSuperAdmin, optionalAuth }
