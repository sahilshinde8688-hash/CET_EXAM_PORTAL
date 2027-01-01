const express = require('express')
const router = express.Router()
const jwt = require('jsonwebtoken')
const crypto = require('crypto')
const bcrypt = require('bcryptjs')
const db = require('../services/dbService')
const notifications = require('../services/notificationService')
const { passwordMatches } = require('../utils/passwordSecurity')
const { getDeviceInfo } = require('../services/sessionService')
const {
  createSessionId,
  signAccessToken,
  createRefreshTokenValue,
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
const { getSessionAbsoluteExpiresAt, getSessionExpiresAt, sendSessionExpired } = require('../config/auth')
const { getMaintenanceSetting } = require('../middleware/maintenanceMode')
const emailNotifications = require('../services/emailNotificationService')
const {
  createAdminMfaChallenge,
  getAdminMfaChallenge,
  hashAdminIdentifier,
  verifyAdminSecondFactor,
  verifyAdminMfaChallenge,
} = require('../services/adminMfaService')
const { hashOpaqueToken, isValidAdminPassword, isValidPassword, PASSWORD_POLICY_MESSAGE } = require('../utils/adminMfa')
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
  const policyRole = db.getSessionPolicyRole(user)
  const policy = await db.getAuthSessionPolicy(policyRole)
  const persistentLogin = policy.persistent_login && rememberMe === true
  const requestedDeviceName = typeof req.body?.deviceName === 'string'
    ? req.body.deviceName.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100)
    : ''
  const lastActivity = new Date()
  const absoluteExpiresAt = new Date(lastActivity.getTime() + policy.max_lifetime_seconds * 1000).toISOString()
  const sessionExpiresAt = new Date(getSessionExpiresAt({
    login_at: lastActivity.toISOString(),
    last_activity: lastActivity.toISOString(),
    absolute_expires_at: absoluteExpiresAt,
  }, policy.inactivity_timeout_seconds, policy.max_lifetime_seconds)).toISOString()
  const accessToken = signAccessToken(userId, sessionId, policy.access_token_seconds, user.role)
  const refreshTokenValue = createRefreshTokenValue()
  const refreshTokenHash = hashToken(refreshTokenValue)

  const session = await db.createSession({
    sessionId,
    userId,
    deviceId: typeof req.body?.deviceId === 'string' ? req.body.deviceId.slice(0, 128) : null,
    platform: ['android', 'ios', 'web'].includes(req.body?.platform) ? req.body.platform : nativeSession ? 'mobile' : 'web',
    deviceName: requestedDeviceName || deviceInfo.deviceName,
    browser: deviceInfo.browser,
    operatingSystem: deviceInfo.operatingSystem,
    ipAddress: deviceInfo.ipAddress,
    country: deviceInfo.country,
    expiresAt: sessionExpiresAt,
    absoluteExpiresAt,
    lastActivity: lastActivity.toISOString(),
    isCurrent: true,
    mfaVerified,
    persistentLogin,
    refreshTokenHash,
    refreshTokenExpiresAt: absoluteExpiresAt,
  }, policy.device_session_limit)
  if (!session?.session_id) throw new Error('Unable to persist the authentication session.')

  try {
    await db.createLoginHistory({
      userId,
      sessionId,
      event: 'login_success',
      ipAddress: deviceInfo.ipAddress,
      userAgent: req.headers['user-agent'],
      browser: deviceInfo.browser,
      operatingSystem: deviceInfo.operatingSystem,
      deviceName: requestedDeviceName || deviceInfo.deviceName,
      country: deviceInfo.country,
    })
  } catch (err) {
    console.warn('LoginHistory log notice:', err.message)
  }

  if (!nativeSession) {
    setAuthCookies(res, accessToken, refreshTokenValue, req.csrfToken, sessionExpiresAt, persistentLogin)
  }

  return {
    ...getUserPayload(user),
    sessionId: session.session_id || sessionId,
    rememberMe: persistentLogin,
    expiresAt: sessionExpiresAt,
    absoluteExpiresAt,
    inactivityTimeoutSeconds: policy.inactivity_timeout_seconds,
    persistentLogin,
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
    const tokenHash = hashToken(refreshToken)
    const storedToken = await db.findRefreshTokenByHash(tokenHash)
    if (!storedToken) {
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }

    if (refreshToken.split('.').length === 3) {
      let legacyToken
      try {
        legacyToken = jwt.verify(refreshToken, process.env.JWT_SECRET)
      } catch {
        clearSessionCookies(res)
        return sendSessionExpired(res)
      }
      if (legacyToken.type !== 'refresh'
        || legacyToken.sessionId !== storedToken.session_id
        || legacyToken.id !== storedToken.user_id) {
        clearSessionCookies(res)
        return sendSessionExpired(res)
      }
    }

    const session = await db.findSessionById(storedToken.session_id)
    const user = await db.findUserById(storedToken.user_id)
    if (!session || !user || session.user_id !== storedToken.user_id) {
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }
    const policy = await db.getAuthSessionPolicy(db.getSessionPolicyRole(user))
    const inactivityDeadline = getSessionExpiresAt(
      session,
      policy.inactivity_timeout_seconds,
      policy.max_lifetime_seconds,
    )
    const absoluteDeadline = getSessionAbsoluteExpiresAt(session, policy.max_lifetime_seconds)
    const absoluteExpiresAt = absoluteDeadline === null ? null : new Date(absoluteDeadline).toISOString()
    if (session.revoked_at || !inactivityDeadline || !absoluteExpiresAt) {
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }
    if (inactivityDeadline <= Date.now()) {
      const expiredAt = new Date().toISOString()
      await db.revokeUserSession(storedToken.user_id, storedToken.session_id, expiredAt)
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }

    if (user.status === 'rejected'
      || user.status === 'suspended'
      || (user.role === 'student' && user.status === 'pending')
      || user.isLocked) {
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }
    if (policy.mfa_required && session.mfa_verified !== true) {
      const revokedAt = new Date().toISOString()
      await db.revokeUserSession(storedToken.user_id, storedToken.session_id, revokedAt)
      clearAuthCookies(res)
      return sendSessionExpired(res)
    }

    const now = new Date()
    const sessionExpiresAt = new Date(getSessionExpiresAt({
      ...session,
      last_activity: now.toISOString(),
    }, policy.inactivity_timeout_seconds, policy.max_lifetime_seconds)).toISOString()
    if (Date.parse(sessionExpiresAt) <= now.getTime()) {
      await db.revokeUserSession(storedToken.user_id, storedToken.session_id, now.toISOString())
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }

    const nextRefreshToken = createRefreshTokenValue()
    const rotation = await db.rotateAuthRefreshToken(
      tokenHash,
      hashToken(nextRefreshToken),
      now.toISOString(),
      sessionExpiresAt,
      absoluteExpiresAt,
    )
    if (rotation?.status === 'reused') {
      await db.createLoginHistory({
        userId: user.id,
        sessionId: storedToken.session_id,
        event: 'refresh_token_reuse_detected',
        ipAddress: getDeviceInfo(req).ipAddress,
        userAgent: req.headers['user-agent'],
      })
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }
    if (rotation?.status === 'expired' || rotation?.status === 'invalid') {
      if (rotation.status === 'expired') {
        await db.revokeUserSession(storedToken.user_id, storedToken.session_id, now.toISOString())
      }
      clearSessionCookies(res)
      return sendSessionExpired(res)
    }
    if (rotation?.status !== 'rotated') {
      throw new Error(`Unexpected refresh-token rotation status: ${rotation?.status || 'missing'}`)
    }

    const persistentLogin = policy.persistent_login && session.persistent_login === true
    const accessToken = signAccessToken(user.id, storedToken.session_id, policy.access_token_seconds, user.role)
    if (!nativeSession) {
      setAuthCookies(res, accessToken, nextRefreshToken, req.csrfToken, sessionExpiresAt, persistentLogin)
    }

    if (recordRefreshHistory && rotation?.status === 'rotated') {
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
      accessTokenExpiresAt: new Date(now.getTime() + policy.access_token_seconds * 1000).toISOString(),
      absoluteExpiresAt: session.absolute_expires_at || null,
      inactivityTimeoutSeconds: policy.inactivity_timeout_seconds,
      persistentLogin,
      ...(nativeSession
        ? { accessToken, refreshToken: nextRefreshToken }
        : {}),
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
  if (!isValidPassword(normalizedPassword)) {
    return res.status(400).json({ success: false, message: PASSWORD_POLICY_MESSAGE })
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
  const { name, email, phone, branch, batch, classLevel } = req.body
  try {
    if (!name || !email || !phone || !branch || !batch || !classLevel) {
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
    if (!['Class 11', 'Class 12'].includes(classLevel)) {
      return res.status(400).json({ success: false, message: 'Select a valid class.' })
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
        classLevel,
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
    await notifications.notifyAdminActivity({
      branch,
      title: 'New student registered',
      message: `${createdUser.name} registered for ${branch}.`,
      targetPage: 'registrations',
      targetType: 'student',
      targetId: createdUser.id,
      dedupeKey: `student:${createdUser.id}:registered`,
    }).catch(error => console.error('[notifications] Could not notify admins of registration:', error.message))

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

    if (user.status === 'rejected' || user.status === 'suspended') {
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

    const policy = await db.getAuthSessionPolicy(db.getSessionPolicyRole(user))
    if (user.role === 'student' && !user.totpEnabled && !policy.mfa_required) {
      const authSession = await createAuthSession(user, req, res, Boolean(rememberMe), true, nativeSession)
      res.setHeader('Cache-Control', 'no-store')
      return res.status(200).json(authSession)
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
    accessTokenExpiresAt: req.accessTokenExpiresAt,
    absoluteExpiresAt: req.sessionAbsoluteExpiresAt || null,
    inactivityTimeoutSeconds: req.sessionInactivityTimeoutSeconds,
    persistentLogin: req.sessionPersistentLogin === true,
    user: getUserPayload(req.user),
  })
})

router.get('/sessions', sensitiveHeaders, protect, async (req, res) => {
  try {
    const sessions = await db.getUserSessions(req.user.id || req.user._id)
    const now = Date.now()
    return res.json({
      sessions: sessions.map(item => ({
        id: item.session_id,
        deviceId: item.device_id || null,
        deviceName: item.device_name || 'Unknown device',
        platform: item.platform || 'web',
        browser: item.browser || 'Unknown browser',
        operatingSystem: item.operating_system || 'Unknown OS',
        loginAt: item.login_at,
        lastActivity: item.last_activity,
        expiresAt: item.expires_at,
        absoluteExpiresAt: item.absolute_expires_at || null,
        isCurrent: item.session_id === req.sessionId,
        isActive: !item.revoked_at && Date.parse(item.expires_at) > now,
      })),
    })
  } catch (error) {
    console.error('Could not load account sessions:', error.message)
    return res.status(500).json({ success: false, message: 'Unable to load your signed-in devices.' })
  }
})

router.get('/security/activity', sensitiveHeaders, protect, async (req, res) => {
  try {
    const activity = await db.getUserLoginHistory(req.user.id || req.user._id, 30)
    return res.json({ activity })
  } catch (error) {
    console.error('Could not load account security activity:', error.message)
    return res.status(500).json({ success: false, message: 'Unable to load recent sign-in activity.' })
  }
})

router.delete('/sessions/:id', sensitiveHeaders, protect, validateCsrfToken, async (req, res) => {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) {
      return res.status(400).json({ success: false, message: 'The device session identifier is invalid.' })
    }
    const userId = req.user.id || req.user._id
    const revoked = await db.revokeUserSession(userId, req.params.id)
    if (!revoked) return res.status(404).json({ success: false, message: 'That device is no longer signed in.' })

    await db.createLoginHistory({
      userId,
      sessionId: req.params.id,
      event: 'session_revoked_by_user',
      ipAddress: getDeviceInfo(req).ipAddress,
      userAgent: req.headers['user-agent'],
    })
    if (req.params.id === req.sessionId) clearAuthCookies(res)
    return res.json({ success: true, currentDevice: req.params.id === req.sessionId })
  } catch (error) {
    console.error('Could not revoke account session:', error.message)
    return res.status(500).json({ success: false, message: 'Unable to sign out that device.' })
  }
})

router.post('/logout-all', sensitiveHeaders, protect, validateCsrfToken, async (req, res) => {
  try {
    const userId = req.user.id || req.user._id
    const revoked = await db.revokeUserSessions(userId)
    await db.createLoginHistory({
      userId,
      sessionId: req.sessionId,
      event: 'logout_all_devices',
      ipAddress: getDeviceInfo(req).ipAddress,
      userAgent: req.headers['user-agent'],
    })
    clearAuthCookies(res)
    return res.json({ success: true, revokedSessions: revoked.length })
  } catch (error) {
    console.error('Could not sign out all account sessions:', error.message)
    return res.status(500).json({ success: false, message: 'Unable to sign out all devices.' })
  }
})

module.exports = router
