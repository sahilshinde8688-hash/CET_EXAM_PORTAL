const assert = require('node:assert/strict')
const test = require('node:test')
const Module = require('node:module')
const { SUPER_ADMIN_EMAIL } = require('../utils/adminRoles')

let maintenanceEnabled = true
let authenticatedUser = null

const supabase = {
  from: () => ({
    select: () => ({
      in: async () => ({
        data: [
          { key: 'maintenance_mode', value: maintenanceEnabled },
          { key: 'maintenance_reason', value: 'Scheduled maintenance' },
        ],
        error: null,
      }),
    }),
  }),
}

const auth = {
  optionalAuth: async (req, res, next) => {
    if (authenticatedUser) req.user = authenticatedUser
    return next()
  },
}

const replaceModule = (request, exports) => {
  const filename = require.resolve(request)
  const module = new Module(filename)
  module.filename = filename
  module.loaded = true
  module.exports = exports
  require.cache[filename] = module
}

replaceModule('../config/supabase', supabase)
replaceModule('../middleware/auth', auth)
const { invalidateMaintenanceSetting, maintenanceMode } = require('../middleware/maintenanceMode')

const runMiddleware = async (path, body = {}) => {
  let continued = false
  let statusCode = 200
  let responseBody = null
  const response = {
    status(code) {
      statusCode = code
      return this
    },
    json(value) {
      responseBody = value
      return this
    },
  }
  await maintenanceMode({ path, body }, response, () => { continued = true })
  return { continued, statusCode, responseBody }
}

test('maintenance blocks standard login but permits the Super Admin login portal', async () => {
  maintenanceEnabled = true
  authenticatedUser = null
  invalidateMaintenanceSetting()

  const standardLogin = await runMiddleware('/auth/login')
  assert.equal(standardLogin.statusCode, 503)
  assert.equal(standardLogin.responseBody.code, 'MAINTENANCE_MODE')

  authenticatedUser = { role: 'admin', email: SUPER_ADMIN_EMAIL }
  const standardAdminLogin = await runMiddleware('/auth/login')
  assert.equal(standardAdminLogin.statusCode, 503)

  authenticatedUser = null
  const superAdminLogin = await runMiddleware('/auth/login', { portal: 'super-admin' })
  assert.equal(superAdminLogin.continued, true)

  const superAdminMfa = await runMiddleware('/auth/mfa/verify', { portal: 'super-admin' })
  assert.equal(superAdminMfa.continued, true)

  const standardMfa = await runMiddleware('/auth/mfa/verify')
  assert.equal(standardMfa.statusCode, 503)
})

test('maintenance status remains public and authenticated Super Admins retain API access', async () => {
  maintenanceEnabled = true
  authenticatedUser = null
  invalidateMaintenanceSetting()

  assert.equal((await runMiddleware('/maintenance/status')).continued, true)

  authenticatedUser = { role: 'admin', email: SUPER_ADMIN_EMAIL }
  assert.equal((await runMiddleware('/tests')).continued, true)
  authenticatedUser = null
})

test('ordinary login remains available when maintenance is disabled', async () => {
  maintenanceEnabled = false
  authenticatedUser = null
  invalidateMaintenanceSetting()

  assert.equal((await runMiddleware('/auth/login')).continued, true)
  maintenanceEnabled = true
  invalidateMaintenanceSetting()
})
