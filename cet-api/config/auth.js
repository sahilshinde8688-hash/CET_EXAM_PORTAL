const DEFAULT_SESSION_INACTIVITY_TIMEOUT_SECONDS = 30 * 24 * 60 * 60
const SESSION_MAX_LIFETIME_SECONDS = 30 * 24 * 60 * 60
const configuredTimeoutMinutes = Number(process.env.SESSION_INACTIVITY_TIMEOUT_MINUTES)
const SESSION_INACTIVITY_TIMEOUT_SECONDS = Number.isSafeInteger(configuredTimeoutMinutes)
  && configuredTimeoutMinutes >= 1
  && configuredTimeoutMinutes <= 43200
  ? configuredTimeoutMinutes * 60
  : DEFAULT_SESSION_INACTIVITY_TIMEOUT_SECONDS
const ACCESS_TOKEN_MAX_AGE_SECONDS = 15 * 60
const SESSION_EXPIRED_MESSAGE = 'Your session expired after inactivity or reaching its maximum lifetime. Please sign in again.'

const DEFAULT_SESSION_POLICIES = Object.freeze({
  student: Object.freeze({
    access_token_seconds: ACCESS_TOKEN_MAX_AGE_SECONDS,
    inactivity_timeout_seconds: 30 * 24 * 60 * 60,
    max_lifetime_seconds: 30 * 24 * 60 * 60,
    refresh_token_rotation: true,
    persistent_login: true,
    device_session_limit: 5,
    mfa_required: false,
  }),
  admin: Object.freeze({
    access_token_seconds: ACCESS_TOKEN_MAX_AGE_SECONDS,
    inactivity_timeout_seconds: 15 * 60,
    max_lifetime_seconds: 12 * 60 * 60,
    refresh_token_rotation: true,
    persistent_login: false,
    device_session_limit: 3,
    mfa_required: true,
  }),
  super_admin: Object.freeze({
    access_token_seconds: ACCESS_TOKEN_MAX_AGE_SECONDS,
    inactivity_timeout_seconds: 10 * 60,
    max_lifetime_seconds: 8 * 60 * 60,
    refresh_token_rotation: true,
    persistent_login: false,
    device_session_limit: 2,
    mfa_required: true,
  }),
})

const getSessionAbsoluteExpiresAt = (
  session,
  maxLifetimeSeconds = SESSION_MAX_LIFETIME_SECONDS,
) => {
  const sessionStartedAt = Date.parse(session?.login_at || session?.created_at || '')
  const storedAbsoluteDeadline = Date.parse(session?.absolute_expires_at || '')
  const policyDeadline = Number.isFinite(sessionStartedAt)
    ? sessionStartedAt + maxLifetimeSeconds * 1000
    : Number.POSITIVE_INFINITY
  const deadline = Math.min(policyDeadline, Number.isFinite(storedAbsoluteDeadline) ? storedAbsoluteDeadline : Number.POSITIVE_INFINITY)
  return Number.isFinite(deadline) ? deadline : null
}

const getSessionExpiresAt = (
  session,
  inactivityTimeoutSeconds = SESSION_INACTIVITY_TIMEOUT_SECONDS,
  maxLifetimeSeconds = SESSION_MAX_LIFETIME_SECONDS,
) => {
  const lastActivity = Date.parse(session?.last_activity || session?.login_at || session?.created_at || '')
  const absoluteDeadline = getSessionAbsoluteExpiresAt(session, maxLifetimeSeconds)
  if (!Number.isFinite(lastActivity) || absoluteDeadline === null) return null
  const inactivityDeadline = lastActivity + inactivityTimeoutSeconds * 1000
  return Math.min(inactivityDeadline, absoluteDeadline)
}

const sendSessionExpired = (res) => res.status(401).json({
  success: false,
  code: 'SESSION_EXPIRED',
  message: SESSION_EXPIRED_MESSAGE,
})

module.exports = {
  ACCESS_TOKEN_MAX_AGE_SECONDS,
  DEFAULT_SESSION_INACTIVITY_TIMEOUT_SECONDS,
  SESSION_MAX_LIFETIME_SECONDS,
  SESSION_EXPIRED_MESSAGE,
  SESSION_INACTIVITY_TIMEOUT_SECONDS,
  DEFAULT_SESSION_POLICIES,
  getSessionAbsoluteExpiresAt,
  getSessionExpiresAt,
  sendSessionExpired,
}
