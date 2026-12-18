const express = require('express')
const router = express.Router()
const jwt = require('jsonwebtoken')
const crypto = require('crypto')
const bcrypt = require('bcryptjs')
const db = require('../services/dbService')
const { passwordMatches } = require('../utils/passwordSecurity')
const { getDeviceInfo } = require('../services/sessionService')
const {
  createSessionId,
  signAccessToken,
  signRefreshToken,
  setAuthCookies,
  setMfaChallengeCookie,
  clearMfaChallengeCookie,
  clearSessionCookies,
  clearAuthCookies,
  hashToken,
} = require('../utils/authHelpers')
const { validateCsrfToken } = require('../middleware/csrf')
const { sensitiveHeaders } = require('../middleware/securityHeaders')
const { loginLimiter, registerLimiter, refreshLimiter, passwordResetLimiter, adminMfaLimiter } = require('../middleware/rateLimit')
const { protect, protectWithoutActivity } = require('../middleware/auth')
const { getSessionExpiresAt, sendSessionExpired } = require('../config/auth')
const { getMaintenanceSetting } = require('../middleware/maintenanceMode')
const emailNotifications = require('../services/emailNotificationService')
const {
  createAdminMfaChallenge,
  getAdminMfaChallenge,
  hashAdminIdentifier,
  verifyAdminSecondFactor,
  verifyAdminMfaChallenge,
} = require('../services/adminMfaService')
const { hashOpaqueToken, isValidAdminPassword } = require('../utils/adminMfa')
const { isSuperAdminUser } = require('../utils/adminRoles')

const getUserPayload = (user) => ({
  _id: user.id || user._id,
  id: user.id || user._id,
  name: user.name,
  email: user.email,
  branch: user.branch,
  branchId: user.branchId || null,
  role: user.role,
  adminRole: user.adminRole,
  status: user.status,
  mhcetId: user.mhcetId,
  phone: user.phone,
  guardianEmail: user.guardianEmail || null,
  parentResultEmailConsent: Boolean(user.parentResultEmailConsent),
  batch: user.batch,
  photo: user.photo,
  totpEnabled: user.totpEnabled === true,
  mustResetPassword: user.mustResetPassword,
})

const createAuthSession = async (user, req, res, rememberMe = false, mfaVerified = false, nativeSession = false) => {
  const sessionId = createSessionId()
  const deviceInfo = getDeviceInfo(req)
  const userId = user.id || user._id
  const inactivityTimeoutSeconds = await db.getSessionInactivityTimeoutSeconds()
  const lastActivity = new Date()
  const sessionExpiresAt = new Date(getSessionExpiresAt({
    login_at: lastActivity.toISOString(),
    last_activity: lastActivity.toISOString(),
  }, inactivityTimeoutSeconds)).toISOString()
  const accessToken = signAccessToken(userId, sessionId)
  const refreshTokenValue = signRefreshToken(userId, sessionId, rememberMe)
  const refreshTokenHash = hashToken(refreshTokenValue)

  const session = await db.createSession({
    sessionId,
    userId,
    deviceName: deviceInfo.deviceName,
    browser: deviceInfo.browser,
    operatingSystem: deviceInfo.operatingSystem,
    ipAddress: deviceInfo.ipAddress,
    country: deviceInfo.country,
    expiresAt: sessionExpiresAt,
    lastActivity: lastActivity.toISOString(),
    isCurrent: true,
    mfaVerified,
  })
  if (!session?.session_id) throw new Error('Unable to persist the authentication session.')

  try {
    const refreshRecord = await db.createRefreshToken({
      userId,
      sessionId,
      tokenHash: refreshTokenHash,
      deviceName: deviceInfo.deviceName,
      browser: deviceInfo.browser,
      operatingSystem: deviceInfo.operatingSystem,
      ipAddress: deviceInfo.ipAddress,
      country: deviceInfo.country,
      expiresAt: sessionExpiresAt,
    })
    if (!refreshRecord?.id) throw new Error('Unable to persist the refresh token.')
  } catch (err) {
    try {
      await db.deleteSession(sessionId)
    } catch (cleanupError) {
      console.error('Failed to clean up an incomplete authentication session:', cleanupError.message)
    }
    throw err
  }

  try {
    await db.createLoginHistory({
      userId,
      sessionId,
      event: 'login_success',
      ipAddress: deviceInfo.ipAddress,
      userAgent: req.headers['user-agent'],
      browser: deviceInfo.browser,
      operatingSystem: deviceInfo.operatingSystem,
      deviceName: deviceInfo.deviceName,
      country: deviceInfo.country,
    })
  } catch (err) {
    console.warn('LoginHistory log notice:', err.message)
  }

  if (!nativeSession) {
    setAuthCookies(res, accessToken, refreshTokenValue, req.csrfToken, sessionExpiresAt)
  }

  return {
    ...getUserPayload(user),
    sessionId: session.session_id || sessionId,
    rememberMe,
    expiresAt: sessionExpiresAt,
    inactivityTimeoutSeconds,
    ...(nativeSession ? { accessToken, refreshToken: refreshTokenValue } : {}),
  }
}

const refreshUserSession = async (req, res, recordRefreshHistory = false) => {
  const nativeSession = !req.cookies?.refreshToken && req.body?.nativeSession === true
  const refreshToken = req.cookies?.refreshToken || (nativeSession ? req.body?.refreshToken : null)
  res.setHeader('Cache-Control', 'no-store')
  if (typeof refreshToken !== 'string' || refreshToken.length < 40 || refreshToken.length > 4096) {
    clearSessionCookies(res)
    return sendSessionExpired(res)
  }

  try {
    const decoded = jwt.verify(refreshToken, process.env.JWT_SECRET)
    if (decoded.type !== 'refresh') {
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }

    const tokenHash = hashToken(refreshToken)
    const storedToken = await db.findRefreshTokenByHash(tokenHash)

    if (!storedToken || storedToken.revoked_at || storedToken.session_id !== decoded.sessionId || storedToken.user_id !== decoded.id) {
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }

    const session = await db.findSessionById(storedToken.session_id)
    const inactivityTimeoutSeconds = await db.getSessionInactivityTimeoutSeconds()
    const inactivityDeadline = getSessionExpiresAt(session, inactivityTimeoutSeconds)
    if (!session || session.revoked_at || session.user_id !== storedToken.user_id || !inactivityDeadline) {
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }
    if (inactivityDeadline <= Date.now()) {
      const expiredAt = new Date().toISOString()
      await db.updateSession(storedToken.session_id, { revoked_at: expiredAt, expires_at: expiredAt, is_current: false })
      await db.updateRefreshToken(storedToken.id, { revoked_at: expiredAt })
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }

    const user = await db.findUserById(storedToken.user_id)
    if (!user || user.status === 'rejected' || (user.role === 'student' && user.status === 'pending')) {
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }
    if (session.mfa_verified !== true) {
      const revokedAt = new Date().toISOString()
      await db.updateSession(storedToken.session_id, { revoked_at: revokedAt, expires_at: revokedAt, is_current: false })
      await db.updateRefreshToken(storedToken.id, { revoked_at: revokedAt })
      clearAuthCookies(res)
      return sendSessionExpired(res)
    }

    const rememberMe = decoded.rememberMe === true
    const now = new Date()
    const sessionExpiresAt = new Date(getSessionExpiresAt({
      ...session,
      last_activity: now.toISOString(),
    }, inactivityTimeoutSeconds)).toISOString()
    await db.updateSession(storedToken.session_id, {
      last_activity: now.toISOString(),
      expires_at: sessionExpiresAt,
      is_current: true,
    })
    await db.updateRefreshToken(storedToken.id, { expires_at: sessionExpiresAt })

    const accessToken = signAccessToken(user.id, storedToken.session_id)
    if (!nativeSession) {
      setAuthCookies(res, accessToken, refreshToken, req.csrfToken, sessionExpiresAt)
    }

    if (recordRefreshHistory) {
      await db.createLoginHistory({
        userId: user.id,
        sessionId: storedToken.session_id,
        event: 'refresh_success',
        ipAddress: getDeviceInfo(req).ipAddress,
        userAgent: req.headers['user-agent'],
      })
    }

    return res.json({
      success: true,
      user: getUserPayload(user),
      sessionId: storedToken.session_id,
      expiresAt: sessionExpiresAt,
      inactivityTimeoutSeconds,
      ...(nativeSession ? { accessToken, refreshToken } : {}),
    })
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError' || err.name === 'NotBeforeError') {
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }
    console.error('Session refresh failed:', err.message || err)
    return res.status(500).json({ success: false, message: 'Unable to refresh your session.' })
  }
}

// POST /api/auth/register
router.post('/setup-password', validateCsrfToken, passwordResetLimiter, async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token : ''
  const password = typeof req.body?.newPassword === 'string' ? req.body.newPassword : ''
  if (token.length < 40 || token.length > 128) {
    return res.status(400).json({ success: false, message: 'The account setup link is invalid or expired. Ask your administrator to send a new one.' })
  }
  const normalizedPassword = password.trim()
  if (normalizedPassword.length < 8 || Buffer.byteLength(normalizedPassword, 'utf8') > 72) {
    return res.status(400).json({ success: false, message: 'Choose a password between 8 and 72 UTF-8 bytes.' })
  }

  try {
    const passwordHash = await bcrypt.hash(normalizedPassword, 12)
    const userId = await emailNotifications.completeAccountSetup(token, passwordHash)
    if (!userId) {
      return res.status(400).json({ success: false, message: 'The account setup link is invalid, expired, or already used.' })
    }
    try {
      const user = await db.findUserById(userId)
      if (user) await emailNotifications.sendPasswordChangedNotification(user)
    } catch (emailError) {
      console.error('[email] Could not queue account setup security notice:', emailError.message)
    }
    res.json({ success: true, message: 'Your password is set. You can now sign in to CETNova.' })
  } catch (error) {
    console.error('[auth] Account password setup failed:', error.message)
    res.status(503).json({ success: false, message: 'Unable to complete account setup. Verify that the latest database migrations are installed.' })
  }
})

router.post('/register', sensitiveHeaders, registerLimiter, async (req, res) => {
  const { name, email, phone, branch, batch } = req.body
  try {
    if (!name || !email || !phone || !branch || !batch) {
      return res.status(400).json({ success: false, message: 'All fields are required.' })
    }

    const cleanEmail = String(email).toLowerCase().trim()
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!emailRegex.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Invalid email address format.' })
    }

    const cleanPhone = String(phone).replace(/[^\d+]/g, '').trim()
    if (cleanPhone.length < 10 || cleanPhone.length > 15) {
      return res.status(400).json({ success: false, message: 'Invalid phone number.' })
    }

    const validBranches = ['Byculla', 'Worli', 'Prabhadevi']
    if (!validBranches.includes(branch)) {
      return res.status(400).json({ success: false, message: `Invalid branch. Must be one of: ${validBranches.join(', ')}` })
    }

    const numBatch = Number(batch)
    if (!Number.isInteger(numBatch) || ![1, 2].includes(numBatch)) {
      return res.status(400).json({ success: false, message: 'Select a valid batch.' })
    }

    let createdUser = null

    try {
      const exists = await db.findUserByEmail(cleanEmail)
      if (exists) return res.status(400).json({ success: false, message: 'Email already registered.' })

      createdUser = await db.createUser({
        name: String(name).trim().slice(0, 100),
        email: cleanEmail,
        phone: cleanPhone,
        branch,
        batch: numBatch,
        role: 'student',
        status: 'pending',
      })
    } catch (dbErr) {
      if (dbErr.code === '23505' || dbErr.message?.includes('duplicate key')) {
        return res.status(400).json({ success: false, message: 'Email already registered.' })
      }
      return res.status(400).json({ success: false, message: 'Registration failed: ' + dbErr.message })
    }

    if (!createdUser?.id) {
      return res.status(500).json({ success: false, message: 'Registration could not be completed.' })
    }

    delete createdUser.password
    delete createdUser.mhcetPassword

    return res.status(201).json({
      success: true,
      message: 'Registration submitted! Your account is under review. You will receive your credentials via email once approved.',
      status: 'pending',
      user: getUserPayload(createdUser),
    })
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error during registration.' })
  }
})

// POST /api/auth/login
router.post('/login', validateCsrfToken, sensitiveHeaders, loginLimiter, async (req, res) => {
  const { email, password, rememberMe } = req.body
  const nativeSession = req.body?.nativeSession === true

  if (!email || !password) {
    return res.status(400).json({ success: false, message: 'Email/ID and password are required.' })
  }

  try {
    let user = null
    const input = String(email).trim()

    if (/^MHC-/i.test(input)) {
      user = await db.findUserByMhcetId(input.toUpperCase())
    } else if (/^CN-ADM-\d{4,}$/i.test(input)) {
      user = await db.findUserByAdminCode(input.toUpperCase())
    } else {
      user = await db.findUserByEmail(input.toLowerCase())
    }

    if (user) user = await db.findMfaUserById(user.id)

    if (!user) {
      await db.createLoginHistory({
        userId: null,
        event: 'login_failed',
        ipAddress: getDeviceInfo(req).ipAddress,
        userAgent: req.headers['user-agent'],
      })
      return res.status(401).json({ success: false, message: 'Invalid credentials.' })
    }

    if (nativeSession && user.role !== 'student') {
      return res.status(403).json({
        success: false,
        code: 'STUDENT_ACCOUNT_REQUIRED',
        message: 'The CETNova mobile app is available to student accounts only.',
      })
    }

    if (req.body?.portal === 'super-admin' && !isSuperAdminUser(user)) {
      await db.createLoginHistory({
        userId: user.id,
        event: 'login_failed',
        ipAddress: getDeviceInfo(req).ipAddress,
        userAgent: req.headers['user-agent'],
      })
      return res.status(401).json({ success: false, message: 'Invalid credentials.' })
    }

    if (user.role === 'admin' && !['approved', null, undefined].includes(user.status)) {
      return res.status(401).json({ success: false, message: 'Invalid credentials.' })
    }

    if (user.role === 'student' && user.status === 'pending') {
      return res.status(403).json({
        success: false,
        message: 'Your account is pending admin approval. You will receive an email once approved.',
      })
    }

    if (user.status === 'rejected' && user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Your account has been deactivated.' })
    }

    const isAdmin = user.role === 'admin'
    if (isAdmin && user.isLocked) {
      await db.createLoginHistory({
        userId: user.id,
        event: 'login_locked',
        ipAddress: getDeviceInfo(req).ipAddress,
        userAgent: req.headers['user-agent'],
      })
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_LOCKED',
        message: 'Your account has been locked. Please contact the Super Admin.',
        lockedReason: user.lockedReason || null,
      })
    }

    const identifierHash = isAdmin ? hashAdminIdentifier(user.email) : null
    if (identifierHash) {
      const loginLock = await db.getAdminAuthLock(identifierHash)
      if (loginLock?.is_locked) {
        return res.status(401).json({ success: false, message: 'Invalid credentials.' })
      }
    }

    const isMatch = await passwordMatches(password, user, (userId, updates) => db.updateUser(userId, updates))

    if (!isMatch) {
      if (identifierHash) await db.recordAdminAuthFailure(identifierHash)
      await db.createLoginHistory({
        userId: user.id,
        event: 'login_failed',
        ipAddress: getDeviceInfo(req).ipAddress,
        userAgent: req.headers['user-agent'],
      })
      return res.status(401).json({ success: false, message: 'Invalid credentials.' })
    }

    if (isAdmin) {
      if (!isValidAdminPassword(password) && !user.mustResetPassword) {
        await db.updateUser(user.id, { mustResetPassword: true })
        user.mustResetPassword = true
      }
    }

    if (['student', 'teacher'].includes(user.role) && !user.totpEnabled) {
      const payload = await createAuthSession(user, req, res, Boolean(rememberMe), true, nativeSession)
      res.setHeader('Cache-Control', 'no-store')
      return res.status(200).json(payload)
    }

    if (isAdmin && !user.totpEnabled && user.adminMfaSkippedAt && !isSuperAdminUser(user)) {
      const payload = await createAuthSession(user, req, res, Boolean(rememberMe), true, nativeSession)
      res.setHeader('Cache-Control', 'no-store')
      return res.status(200).json(payload)
    }

    const challenge = await createAdminMfaChallenge(user, Boolean(rememberMe))
    if (!nativeSession) {
      setMfaChallengeCookie(res, challenge.challengeToken, challenge.expiresAt)
    }
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ requiresMfa: true, ...challenge })
  } catch (err) {
    console.error('Login route error:', err.message || err)
    return res.status(503).json({ success: false, message: 'Authentication service is temporarily unavailable. Please try again later.' })
  }
})

const verifyMfa = async (req, res) => {
  const nativeSession = req.body?.nativeSession === true
  try {
    const challengeToken = req.cookies?.adminMfaChallengeToken || req.body?.challengeToken
    const maintenance = await getMaintenanceSetting()
    if (maintenance.enabled) {
      if (req.body?.portal !== 'super-admin'
        || typeof challengeToken !== 'string'
        || challengeToken.length < 40
        || challengeToken.length > 128) {
        res.setHeader('Cache-Control', 'no-store')
        return res.status(503).json({
          success: false,
          code: 'MAINTENANCE_MODE',
          message: maintenance.message || 'The system is under maintenance. Please try again later.',
        })
      }

      const challenge = await db.findAdminMfaChallenge(hashOpaqueToken(challengeToken))
      const challengeUser = challenge ? await db.findMfaUserById(challenge.user_id) : null
      if (!isSuperAdminUser(challengeUser)) {
        res.setHeader('Cache-Control', 'no-store')
        return res.status(503).json({
          success: false,
          code: 'MAINTENANCE_MODE',
          message: maintenance.message || 'The system is under maintenance. Please try again later.',
        })
      }
    }

    const result = await verifyAdminMfaChallenge(challengeToken, req.body?.code)
    if (!result) {
      clearMfaChallengeCookie(res)
      res.setHeader('Cache-Control', 'no-store')
      return res.status(401).json({
        success: false,
        code: 'MFA_CHALLENGE_EXPIRED',
        message: 'Your verification request expired. Please sign in again.',
      })
    }
    if (!result.valid) {
      if (result.locked) clearMfaChallengeCookie(res)
      if (!result.locked) {
        const identifierHash = hashAdminIdentifier(result.user.email)
        await db.recordAdminAuthFailure(identifierHash)
        await db.createLoginHistory({
          userId: result.user.id,
          event: 'mfa_failed',
          ipAddress: getDeviceInfo(req).ipAddress,
          userAgent: req.headers['user-agent'],
        })
      }
      res.setHeader('Cache-Control', 'no-store')
      return res.status(result.locked ? 403 : 401).json({
        success: false,
        code: result.locked ? 'ACCOUNT_LOCKED' : 'MFA_INVALID_CODE',
        message: result.locked
          ? 'Your account has been temporarily locked. Please contact your administrator.'
          : 'Incorrect verification code. Please try again.',
      })
    }

    if (nativeSession && result.user.role !== 'student') {
      clearMfaChallengeCookie(res)
      res.setHeader('Cache-Control', 'no-store')
      return res.status(403).json({
        success: false,
        code: 'STUDENT_ACCOUNT_REQUIRED',
        message: 'The CETNova mobile app is available to student accounts only.',
      })
    }

    if (!nativeSession) clearMfaChallengeCookie(res)
    await db.clearAdminAuthFailures(hashAdminIdentifier(result.user.email))
    const payload = await createAuthSession(result.user, req, res, result.rememberMe, true, nativeSession)
    if (result.user.mustResetPassword) payload.mustResetPassword = true
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({
      ...payload,
      ...(result.backupCodes ? { backupCodes: result.backupCodes } : {}),
      ...(result.usedRecoveryCode ? { usedRecoveryCode: true } : {}),
    })
  } catch (err) {
    console.error('MFA verification failed:', err.message || err)
    return res.status(503).json({ success: false, message: 'Authentication service is temporarily unavailable.' })
  }
}

router.get('/mfa/pending', sensitiveHeaders, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store')
    const challenge = await getAdminMfaChallenge(req.cookies?.adminMfaChallengeToken)
    if (!challenge) {
      clearMfaChallengeCookie(res)
      return res.status(200).json({ pending: false })
    }
    return res.status(200).json({ pending: true, challenge })
  } catch (err) {
    console.error('MFA challenge recovery failed:', err.message || err)
    return res.status(503).json({
      success: false,
      message: 'Unable to restore your verification. Please try again.',
    })
  }
})

router.post('/mfa/cancel', validateCsrfToken, sensitiveHeaders, async (req, res) => {
  try {
    const challengeToken = req.cookies?.adminMfaChallengeToken
    if (challengeToken) {
      await db.markAdminMfaChallengeUsed(hashOpaqueToken(challengeToken))
    }
    clearMfaChallengeCookie(res)
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ success: true })
  } catch (err) {
    console.error('MFA challenge cancellation failed:', err.message || err)
    return res.status(503).json({
      success: false,
      message: 'Unable to cancel verification. Please try again.',
    })
  }
})

router.post('/mfa/setup/skip', validateCsrfToken, sensitiveHeaders, adminMfaLimiter, async (req, res) => {
  try {
    const challengeToken = req.cookies?.adminMfaChallengeToken
      || (typeof req.body?.challengeToken === 'string' ? req.body.challengeToken : '')
    if (typeof challengeToken !== 'string' || challengeToken.length < 40 || challengeToken.length > 128) {
      return res.status(400).json({ success: false, message: 'The setup request is invalid or expired.' })
    }

    const maintenance = await getMaintenanceSetting()
    if (maintenance.enabled) {
      return res.status(503).json({
        success: false,
        code: 'MAINTENANCE_MODE',
        message: maintenance.message || 'The system is under maintenance. Please try again later.',
      })
    }

    const challengeHash = hashOpaqueToken(challengeToken)
    const challenge = await db.findAdminMfaChallenge(challengeHash)
    if (!challenge || challenge.purpose !== 'setup' || challenge.used_at
      || Date.parse(challenge.expires_at) <= Date.now()) {
      return res.status(401).json({
        success: false,
        code: 'MFA_CHALLENGE_EXPIRED',
        message: 'Your verification request expired. Please sign in again.',
      })
    }
    const user = await db.findMfaUserById(challenge.user_id)
    if (!user || user.role !== 'admin' || isSuperAdminUser(user) || user.totpEnabled
      || user.isLocked || !['approved', null, undefined].includes(user.status)) {
      return res.status(403).json({ success: false, message: 'This administrator cannot skip authenticator setup.' })
    }
    const adminMfaSkippedAt = new Date().toISOString()
    await db.updateUser(user.id, { adminMfaSkippedAt })
    if (!await db.markAdminMfaChallengeUsed(challengeHash)) {
      return res.status(401).json({
        success: false,
        code: 'MFA_CHALLENGE_EXPIRED',
        message: 'Your verification request expired. Please sign in again.',
      })
    }

    user.adminMfaSkippedAt = adminMfaSkippedAt
    await db.clearAdminAuthFailures(hashAdminIdentifier(user.email))
    clearMfaChallengeCookie(res)
    const payload = await createAuthSession(user, req, res, challenge.remember_me, true, false)
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json(payload)
  } catch (error) {
    console.error('Administrator authenticator setup skip failed:', error.message || error)
    if (error?.code === 'PGRST204' || /admin_mfa_skipped_at.*schema cache/i.test(error?.message || '')) {
      return res.status(503).json({
        success: false,
        code: 'ADMIN_MFA_MIGRATION_REQUIRED',
        message: 'The database is missing the optional MFA setup migration. Ask an administrator to apply the latest Supabase migration, then sign in again.',
      })
    }
    return res.status(503).json({ success: false, message: 'Unable to continue without authenticator setup. Please try again.' })
  }
})

router.post(['/mfa/verify', '/admin-mfa/verify'], validateCsrfToken, sensitiveHeaders, adminMfaLimiter, verifyMfa)

router.post('/mfa/setup', protect, validateCsrfToken, sensitiveHeaders, adminMfaLimiter, async (req, res) => {
  try {
    if (!['student', 'teacher', 'admin'].includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Authenticator settings are unavailable for this account.' })
    }

    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : ''
    if (!currentPassword || currentPassword.length > 1024) {
      return res.status(400).json({ success: false, message: 'Enter your current password to continue.' })
    }

    const user = await db.findMfaUserById(req.user.id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })
    if (user.totpEnabled) {
      return res.status(409).json({ success: false, message: 'Authenticator protection is already enabled.' })
    }

    const passwordValid = await passwordMatches(currentPassword, user, (userId, updates) => db.updateUser(userId, updates))
    if (!passwordValid) {
      return res.status(401).json({ success: false, message: 'The current password is incorrect.' })
    }

    const challenge = await createAdminMfaChallenge(user)
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ success: true, ...challenge })
  } catch (error) {
    console.error('Authenticator setup could not be started:', error.message || error)
    return res.status(503).json({ success: false, message: 'Unable to start authenticator setup. Please try again.' })
  }
})

router.post('/mfa/setup/verify', protect, validateCsrfToken, sensitiveHeaders, adminMfaLimiter, async (req, res) => {
  const challengeToken = typeof req.body?.challengeToken === 'string' ? req.body.challengeToken : ''
  const code = typeof req.body?.code === 'string' ? req.body.code : ''
  if (challengeToken.length < 40 || challengeToken.length > 128 || code.length > 64) {
    return res.status(400).json({ success: false, message: 'The authenticator setup request is invalid or expired.' })
  }

  try {
    const challengeHash = hashOpaqueToken(challengeToken)
    const challenge = await db.findAdminMfaChallenge(challengeHash)
    if (!challenge || challenge.user_id !== req.user.id || challenge.purpose !== 'setup'
      || challenge.used_at || Date.parse(challenge.expires_at) <= Date.now()) {
      return res.status(400).json({ success: false, message: 'The authenticator setup request is invalid or expired.' })
    }

    const result = await verifyAdminMfaChallenge(challengeToken, code)
    if (!result) {
      return res.status(400).json({ success: false, message: 'The authenticator setup request is invalid or expired.' })
    }
    if (!result.valid) {
      return res.status(401).json({ success: false, message: 'That authenticator code is incorrect. Try again.' })
    }

    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ success: true, totpEnabled: true, backupCodes: result.backupCodes || [] })
  } catch (error) {
    console.error('Authenticator setup verification failed:', error.message || error)
    return res.status(503).json({ success: false, message: 'Unable to verify authenticator setup. Please try again.' })
  }
})

router.post('/mfa/setup/cancel', protect, validateCsrfToken, sensitiveHeaders, adminMfaLimiter, async (req, res) => {
  const challengeToken = typeof req.body?.challengeToken === 'string' ? req.body.challengeToken : ''
  if (challengeToken.length < 40 || challengeToken.length > 128) {
    return res.status(400).json({ success: false, message: 'The authenticator setup request is invalid or expired.' })
  }

  try {
    const challengeHash = hashOpaqueToken(challengeToken)
    const challenge = await db.findAdminMfaChallenge(challengeHash)
    if (!challenge || challenge.user_id !== req.user.id || challenge.purpose !== 'setup' || challenge.used_at) {
      return res.status(400).json({ success: false, message: 'The authenticator setup request is invalid or expired.' })
    }

    await db.markAdminMfaChallengeUsed(challengeHash)
    return res.status(200).json({ success: true })
  } catch (error) {
    console.error('Authenticator setup cancellation failed:', error.message || error)
    return res.status(503).json({ success: false, message: 'Unable to cancel authenticator setup. Please try again.' })
  }
})

router.post('/mfa/disable', protect, validateCsrfToken, sensitiveHeaders, adminMfaLimiter, async (req, res) => {
  try {
    if (!['student', 'teacher'].includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Authenticator protection is required for administrator accounts.' })
    }

    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : ''
    const code = typeof req.body?.code === 'string' ? req.body.code : ''
    if (!currentPassword || currentPassword.length > 1024 || !code || code.length > 64) {
      return res.status(400).json({ success: false, message: 'Enter your current password and authenticator code.' })
    }

    const user = await db.findMfaUserById(req.user.id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })
    if (!user.totpEnabled || !user.totpSecretEncrypted) {
      return res.status(409).json({ success: false, message: 'Authenticator protection is already disabled.' })
    }

    const passwordValid = await passwordMatches(currentPassword, user, (userId, updates) => db.updateUser(userId, updates))
    if (!passwordValid) {
      return res.status(401).json({ success: false, message: 'The current password is incorrect.' })
    }
    if (!await verifyAdminSecondFactor(user, code)) {
      return res.status(401).json({ success: false, message: 'The authenticator or recovery code is incorrect.' })
    }
    if (!await db.disableUserTotp(user.id)) {
      return res.status(409).json({ success: false, message: 'Authenticator protection could not be disabled. Refresh and try again.' })
    }

    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({ success: true, totpEnabled: false })
  } catch (error) {
    console.error('Authenticator protection could not be disabled:', error.message || error)
    return res.status(503).json({ success: false, message: 'Unable to disable authenticator protection. Please try again.' })
  }
})

router.post('/refresh', validateCsrfToken, refreshLimiter, async (req, res) => refreshUserSession(req, res, true))

router.post('/activity', validateCsrfToken, async (req, res) => refreshUserSession(req, res))

router.post('/logout', validateCsrfToken, sensitiveHeaders, async (req, res) => {
  try {
    const now = new Date().toISOString()
    const refreshToken = req.cookies?.refreshToken
      || (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : null)
    const accessToken = req.cookies?.accessToken
      || (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null)
    const tokenRecord = refreshToken && refreshToken.length >= 40 && refreshToken.length <= 4096
      ? await db.findRefreshTokenByHash(hashToken(refreshToken))
      : null
    let sessionId = tokenRecord?.session_id

    if (!sessionId && accessToken) {
      try {
        const decoded = jwt.verify(accessToken, process.env.JWT_SECRET)
        if (decoded.type === 'access') sessionId = decoded.sessionId
      } catch {}
    }

    let sessionUserId = tokenRecord?.user_id
    if (sessionId) {
      const storedSession = await db.findSessionById(sessionId)
      if (storedSession) sessionUserId = storedSession.user_id || sessionUserId
      if (storedSession && !storedSession.revoked_at) {
        await db.updateSession(sessionId, { revoked_at: now, expires_at: now, is_current: false })
      }
    }
    if (tokenRecord && !tokenRecord.revoked_at) {
      await db.updateRefreshToken(tokenRecord.id, { revoked_at: now })
    }

    if (sessionUserId) {
      try {
        await db.createLoginHistory({
          userId: sessionUserId,
          sessionId: sessionId || '',
          event: 'logout',
          ipAddress: getDeviceInfo(req).ipAddress,
          userAgent: req.headers['user-agent'],
        })
      } catch (historyError) {
        console.error('Logout activity record failed:', historyError.message || historyError)
      }
    }

    clearAuthCookies(res)
    return res.status(200).json({ success: true, message: 'Logged out successfully.' })
  } catch (err) {
    clearAuthCookies(res)
    console.error('Logout session revocation failed:', err.message || err)
    return res.status(500).json({ success: false, message: 'Unable to securely end the session.' })
  }
})

router.get('/csrf', (req, res) => {
  return res.json({ success: true, csrfToken: req.csrfToken })
})

router.get('/me', sensitiveHeaders, protect, async (req, res) => {
  return res.json(getUserPayload(req.user))
})

router.get('/session', sensitiveHeaders, protectWithoutActivity, async (req, res) => {
  return res.json({
    authenticated: true,
    expiresAt: req.sessionExpiresAt,
    inactivityTimeoutSeconds: req.sessionInactivityTimeoutSeconds,
    user: getUserPayload(req.user),
  })
})

module.exports = router
