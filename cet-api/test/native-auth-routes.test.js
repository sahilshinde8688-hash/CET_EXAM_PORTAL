const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const express = require('express')
const cookieParser = require('cookie-parser')
const path = require('node:path')
const { after, before, test } = require('node:test')

process.env.JWT_SECRET = 'native-auth-test-jwt-secret'
process.env.CSRF_SECRET = 'native-auth-test-csrf-secret'

const { DEFAULT_SESSION_POLICIES } = require('../config/auth')

const user = {
  id: 'student-1',
  name: 'Test Student',
  email: 'student@example.test',
  role: 'student',
  status: 'approved',
  branch: 'Worli',
  batch: 1,
  phone: '1234567890',
  totpEnabled: true,
}

const sessions = new Map()
const refreshTokens = new Map()
const consumedInitialPasswordUserIds = []
let loginUser = user
let lookedUpAdminCode = null
let pendingRememberMe = false
const database = {
  findUserByEmail: async () => loginUser,
  findUserByMhcetId: async () => loginUser,
  findUserByAdminCode: async code => {
    lookedUpAdminCode = code
    return loginUser
  },
  findMfaUserById: async () => loginUser,
  findAdminMfaChallenge: async () => null,
  markAdminMfaChallengeUsed: async () => true,
  updateUser: async (_id, updates) => {
    loginUser = { ...loginUser, ...updates }
    return loginUser
  },
  findUserById: async id => (id === user.id ? user : null),
  consumeInitialTemporaryPassword: async id => {
    consumedInitialPasswordUserIds.push(id)
    return true
  },
  getAdminAuthLock: async () => null,
  getSessionInactivityTimeoutSeconds: async () => 1800,
  getSessionPolicyRole: policyUser => policyUser.role === 'admin'
    ? policyUser.adminRole === 'super_admin' || policyUser.adminRole === 'Super Admin' ? 'super_admin' : 'admin'
    : 'student',
  getAuthSessionPolicy: async role => DEFAULT_SESSION_POLICIES[role],
  enforceUserSessionLimit: async () => {},
  createSession: async input => {
    const now = new Date().toISOString()
    const session = {
      session_id: input.sessionId,
      user_id: input.userId,
      last_activity: input.lastActivity || now,
      login_at: now,
      created_at: now,
      expires_at: input.expiresAt,
      absolute_expires_at: input.absoluteExpiresAt,
      device_id: input.deviceId,
      platform: input.platform,
      persistent_login: input.persistentLogin,
      mfa_verified: input.mfaVerified,
      revoked_at: null,
    }
    sessions.set(session.session_id, session)
    refreshTokens.set(input.refreshTokenHash, {
      id: `refresh-${input.sessionId}`,
      session_id: input.sessionId,
      user_id: input.userId,
      token_hash: input.refreshTokenHash,
      expires_at: input.refreshTokenExpiresAt,
      revoked_at: null,
    })
    return session
  },
  deleteSession: async id => sessions.delete(id),
  createRefreshToken: async input => {
    const record = {
      id: `refresh-${input.sessionId}`,
      session_id: input.sessionId,
      user_id: input.userId,
      token_hash: input.tokenHash,
      expires_at: input.expiresAt,
      revoked_at: null,
    }
    refreshTokens.set(input.tokenHash, record)
    return record
  },
  findRefreshTokenByHash: async hash => refreshTokens.get(hash) || null,
  rotateAuthRefreshToken: async (oldHash, nextHash, now, expiresAt, tokenExpiresAt) => {
    const current = refreshTokens.get(oldHash)
    if (!current || current.revoked_at) {
      if (current) {
        const session = sessions.get(current.session_id)
        if (session && !session.revoked_at) Object.assign(session, { revoked_at: now, expires_at: now })
        for (const token of refreshTokens.values()) {
          if (token.session_id === current.session_id) token.revoked_at ||= now
        }
      }
      return { status: 'reused' }
    }
    current.revoked_at = now
    current.replaced_by = nextHash
    const next = { ...current, id: `refresh-${nextHash}`, token_hash: nextHash, revoked_at: null, replaced_by: null, expires_at: tokenExpiresAt }
    refreshTokens.set(nextHash, next)
    const session = sessions.get(current.session_id)
    Object.assign(session, { last_activity: now, expires_at: expiresAt })
    return { status: 'rotated' }
  },
  updateRefreshToken: async (id, updates) => {
    const record = [...refreshTokens.values()].find(token => token.id === id)
    if (!record) return null
    Object.assign(record, updates)
    return record
  },
  findSessionById: async id => sessions.get(id) || null,
  updateSession: async (id, updates) => {
    const session = sessions.get(id)
    if (!session) return null
    Object.assign(session, updates)
    return session
  },
  createLoginHistory: async () => ({}),
  clearAdminAuthFailures: async () => {},
}

const noopMiddleware = (_req, _res, next) => next()
const moduleMocks = new Map([
  ['../services/dbService', database],
  ['../utils/passwordSecurity', { passwordMatches: async () => true }],
  ['../services/sessionService', {
    getDeviceInfo: () => ({
      deviceName: 'Test device',
      browser: 'Test',
      operatingSystem: 'Test',
      ipAddress: '127.0.0.1',
      country: '',
    }),
  }],
  ['../services/adminMfaService', {
    createAdminMfaChallenge: async (_user, rememberMe) => {
      pendingRememberMe = rememberMe
      return {
        challengeToken: 'challenge-token-for-native-auth-tests-123456789',
        expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        setupRequired: !loginUser.totpEnabled,
      }
    },
    getAdminMfaChallenge: async () => null,
    hashAdminIdentifier: value => `identifier-${value}`,
    verifyAdminMfaChallenge: async () => ({ valid: true, user: loginUser, rememberMe: pendingRememberMe }),
  }],
  ['../utils/adminMfa', {
    hashOpaqueToken: value => `opaque-${value}`,
    isValidAdminPassword: () => true,
  }],
  ['../utils/adminRoles', {
    isSuperAdminUser: value => value?.role === 'admin' && value?.adminRole === 'super_admin',
    hasAdminPrivileges: value => value?.role === 'admin',
  }],
  ['../middleware/securityHeaders', { sensitiveHeaders: noopMiddleware }],
  ['../middleware/rateLimit', {
    loginLimiter: noopMiddleware,
    registerLimiter: noopMiddleware,
    refreshLimiter: noopMiddleware,
    passwordResetLimiter: noopMiddleware,
    adminMfaLimiter: noopMiddleware,
  }],
  ['../middleware/maintenanceMode', { getMaintenanceSetting: async () => ({ enabled: false }) }],
  ['../services/emailNotificationService', {}],
])

const originalCache = new Map()
for (const [requestPath, exports] of moduleMocks) {
  const resolvedPath = require.resolve(path.join(__dirname, requestPath))
  originalCache.set(resolvedPath, require.cache[resolvedPath])
  require.cache[resolvedPath] = {
    id: resolvedPath,
    filename: resolvedPath,
    loaded: true,
    exports,
  }
}

const authRoutesPath = require.resolve('../routes/authRoutes')
const authRoutes = require(authRoutesPath)
const { createCsrfToken } = require('../middleware/csrf')
const app = express()
app.use(express.json())
app.use(cookieParser())
app.use('/api/auth', authRoutes)
const server = createServer(app)

before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
})

after(async () => {
  if (server.listening) await new Promise(resolve => server.close(resolve))
  for (const [resolvedPath, original] of originalCache) {
    if (original) require.cache[resolvedPath] = original
    else delete require.cache[resolvedPath]
  }
})

test('native MFA returns SecureStore credentials while browser MFA remains cookie-only', async () => {
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/auth`
  const csrfToken = createCsrfToken()

  const nativeLogin = await fetch(`${baseUrl}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ email: user.email, password: 'valid-password', rememberMe: true, nativeSession: true }),
  })
  assert.equal(nativeLogin.status, 200)
  const nativeChallenge = await nativeLogin.json()
  assert.equal(nativeChallenge.requiresMfa, true)
  assert.equal(nativeLogin.headers.get('set-cookie'), null)

  const nativeVerify = await fetch(`${baseUrl}/mfa/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({
      challengeToken: nativeChallenge.challengeToken,
      code: '123456',
      nativeSession: true,
    }),
  })
  assert.equal(nativeVerify.status, 200)
  const nativeSession = await nativeVerify.json()
  assert.equal(typeof nativeSession.accessToken, 'string')
  assert.equal(typeof nativeSession.refreshToken, 'string')
  assert.equal(nativeVerify.headers.get('cache-control'), 'no-store')
  assert.equal(nativeVerify.headers.get('set-cookie'), null)

  const nativeRefresh = await fetch(`${baseUrl}/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ nativeSession: true, refreshToken: nativeSession.refreshToken }),
  })
  assert.equal(nativeRefresh.status, 200)
  const refreshedSession = await nativeRefresh.json()
  assert.equal(typeof refreshedSession.accessToken, 'string')
  assert.notEqual(refreshedSession.refreshToken, nativeSession.refreshToken)
  assert.equal(nativeRefresh.headers.get('cache-control'), 'no-store')
  assert.equal(nativeRefresh.headers.get('set-cookie'), null)

  const currentSession = await fetch(`${baseUrl}/session`, {
    headers: { Authorization: `Bearer ${refreshedSession.accessToken}` },
  })
  assert.equal(currentSession.status, 200)
  assert.equal((await currentSession.json()).authenticated, true)

  const replayedRefresh = await fetch(`${baseUrl}/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ nativeSession: true, refreshToken: nativeSession.refreshToken }),
  })
  assert.equal(replayedRefresh.status, 401)
  assert.ok(sessions.get(nativeSession.sessionId)?.revoked_at)

  const nativeLogout = await fetch(`${baseUrl}/logout`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
      Authorization: `Bearer ${refreshedSession.accessToken}`,
    },
    body: JSON.stringify({ refreshToken: refreshedSession.refreshToken }),
  })
  assert.equal(nativeLogout.status, 200)
  assert.equal((await nativeLogout.json()).success, true)
  assert.ok([...sessions.values()].some(session => session.revoked_at))
  assert.ok([...refreshTokens.values()].some(token => token.revoked_at))

  const browserLogin = await fetch(`${baseUrl}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ email: user.email, password: 'valid-password' }),
  })
  assert.equal(browserLogin.status, 200)
  const browserChallenge = await browserLogin.json()
  assert.match(browserLogin.headers.get('set-cookie') || '', /adminMfaChallengeToken=/)

  const browserVerify = await fetch(`${baseUrl}/mfa/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ challengeToken: browserChallenge.challengeToken, code: '123456' }),
  })
  assert.equal(browserVerify.status, 200)
  const browserSession = await browserVerify.json()
  assert.equal(browserSession.accessToken, undefined)
  assert.equal(browserSession.refreshToken, undefined)
  assert.match(browserVerify.headers.get('set-cookie') || '', /accessToken=/)
})

test('native login cannot issue student sessions to administrator accounts', async () => {
  loginUser = { ...user, role: 'admin' }
  const csrfToken = createCsrfToken()
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ email: user.email, password: 'valid-password', nativeSession: true }),
  })
  assert.equal(response.status, 403)
  assert.equal((await response.json()).code, 'STUDENT_ACCOUNT_REQUIRED')
})

test('administrators can sign in with their generated administrator ID', async () => {
  const admin = { ...user, id: 'admin-1', email: 'admin@example.test', role: 'admin', adminRole: 'ADMIN' }
  loginUser = admin
  lookedUpAdminCode = null
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': createCsrfToken() },
    body: JSON.stringify({ email: 'cn-adm-0003', password: 'valid-password' }),
  })

  assert.equal(response.status, 200)
  assert.equal(lookedUpAdminCode, 'CN-ADM-0003')
  assert.equal((await response.json()).requiresMfa, true)
  loginUser = user
})

test('student MFA is optional while teacher and administrator MFA remains required', async () => {
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/auth`
  const csrfToken = createCsrfToken()
  consumedInitialPasswordUserIds.length = 0
  sessions.clear()
  loginUser = { ...user, role: 'student', totpEnabled: false, initialPasswordAvailable: true, mustResetPassword: true }
  const studentLogin = await fetch(`${baseUrl}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ email: user.email, password: 'valid-password' }),
  })
  assert.equal(studentLogin.status, 200)
  const studentSession = await studentLogin.json()
  assert.equal(studentSession.requiresMfa, undefined)
  assert.equal(typeof studentSession.sessionId, 'string')
  assert.equal(studentSession.persistentLogin, false)

  const rememberedStudentLogin = await fetch(`${baseUrl}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ email: user.email, password: 'valid-password', rememberMe: true, nativeSession: true }),
  })
  assert.equal(rememberedStudentLogin.status, 200)
  const rememberedStudentSession = await rememberedStudentLogin.json()
  assert.equal(rememberedStudentSession.persistentLogin, true)
  assert.equal(typeof rememberedStudentSession.refreshToken, 'string')

  sessions.clear()
  for (const role of ['teacher']) {
    loginUser = { ...user, role, totpEnabled: false, initialPasswordAvailable: true, mustResetPassword: true }
    const login = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({ email: user.email, password: 'valid-password' }),
    })
    assert.equal(login.status, 200)
    const authSession = await login.json()
    assert.equal(authSession.requiresMfa, true)
    assert.equal(authSession.setupRequired, true)
    assert.equal(sessions.size, 0)
  }
  assert.deepEqual(consumedInitialPasswordUserIds, [])

  loginUser = { ...user, role: 'admin', totpEnabled: false }
  const adminLogin = await fetch(`${baseUrl}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ email: user.email, password: 'valid-password' }),
  })
  assert.equal(adminLogin.status, 200)
  assert.equal((await adminLogin.json()).requiresMfa, true)
  loginUser = user
})

test('the MFA setup skip endpoint is no longer available', async () => {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/mfa/setup/skip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': createCsrfToken() },
    body: JSON.stringify({ challengeToken: 'setup-challenge-token-long-enough-for-tests-123456' }),
  })
  assert.equal(response.status, 404)
})
