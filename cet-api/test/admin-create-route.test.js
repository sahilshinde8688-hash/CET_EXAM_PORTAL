const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')
const bcrypt = require('bcryptjs')
const { SUPER_ADMIN_EMAIL } = require('../utils/adminRoles')

let insertedUser
const userQuery = {
  select() {
    return this
  },
  eq() {
    return this
  },
  maybeSingle: async () => ({ data: null, error: null }),
  insert(payload) {
    insertedUser = payload
    return this
  },
  single: async () => ({
    data: {
      id: 'admin-new',
      ...insertedUser,
      phone: null,
      created_at: '2026-12-17T00:00:00.000Z',
    },
    error: null,
  }),
}
const supabase = {
  rpc: async name => {
    assert.equal(name, 'generate_admin_code')
    return { data: 'CN-ADM-0003', error: null }
  },
  from(table) {
    if (table === 'users') return userQuery
    if (table === 'admin_audit_logs') return { insert: async () => ({ error: null }) }
    throw new Error(`Unexpected table: ${table}`)
  },
}
const pass = (req, res, next) => next()
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === '../config/supabase') return supabase
  if (request === '../middleware/auth') return { protect: pass, adminOnly: pass, requireSuperAdmin: pass }
  if (request === '../middleware/rateLimit') return { apiLimiter: pass }
  if (request === '../middleware/csrf') return { validateCsrfToken: pass }
  if (request === '../services/dbService') return {}
  return originalLoad.call(this, request, parent, isMain)
}

let adminSettingsRoutes
try {
  adminSettingsRoutes = require('../routes/adminSettingsRoutes')
} finally {
  Module._load = originalLoad
}

const createAdminHandler = adminSettingsRoutes.stack
  .find(layer => layer.route?.path === '/admins' && layer.route.methods.post)
  .route.stack.at(-1).handle

const createResponse = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code
    return this
  },
  json(body) {
    this.body = body
    return this
  },
})

test('creates an administrator with values required by the users table', async () => {
  insertedUser = null
  const response = createResponse()
  await createAdminHandler({
    body: { name: 'New Admin', email: 'new-admin@example.test', role: 'Basic Admin', branch: 'Worli' },
    user: { id: 'super-admin-id', name: 'Super Admin', role: 'admin', email: SUPER_ADMIN_EMAIL },
    ip: '127.0.0.1',
  }, response)

  assert.equal(response.statusCode, 201)
  assert.equal(insertedUser.branch, 'Worli')
  assert.equal(insertedUser.batch, 2024)
  assert.equal(insertedUser.role, 'admin')
  assert.equal(insertedUser.admin_code, 'CN-ADM-0003')
  assert.equal(insertedUser.must_reset_password, true)
  assert.equal(response.body.admin.id, 'admin-new')
  assert.equal(response.body.admin.admin_code, 'CN-ADM-0003')
  assert.equal(response.body.temporaryPassword, response.body.admin.admin_code)
  assert.equal(await bcrypt.compare(response.body.admin.admin_code, insertedUser.password), true)
})
