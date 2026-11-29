const test = require('node:test')
const assert = require('node:assert/strict')
const bcrypt = require('bcryptjs')
const { legacyPasswordMatches, passwordMatches } = require('../utils/passwordSecurity')

test('legacy password migration stores bcrypt and clears legacy student password', async () => {
  const user = {
    id: 'student-1',
    role: 'student',
    password: 'legacy-secret',
    mhcetPassword: null,
  }
  let persisted

  const matches = await passwordMatches('legacy-secret', user, async (userId, updates) => {
    persisted = { userId, updates }
  })

  assert.equal(matches, true)
  assert.equal(persisted.userId, 'student-1')
  assert.match(persisted.updates.password, /^\$2[aby]\$/)
  assert.equal(persisted.updates.mhcetPassword, null)
  assert.equal(await bcrypt.compare('legacy-secret', persisted.updates.password), true)
})

test('legacy mhcet password migration works without changing reset requirements', async () => {
  const user = {
    id: 'student-2',
    role: 'student',
    password: null,
    mhcetPassword: 'legacy-mhcet-secret',
    mustResetPassword: false,
  }
  let persisted

  const matches = await passwordMatches('legacy-mhcet-secret', user, async (userId, updates) => {
    persisted = { userId, updates }
  })

  assert.equal(matches, true)
  assert.equal(persisted.updates.mhcetPassword, null)
  assert.equal(persisted.updates.mustResetPassword, undefined)
})

test('bcrypt passwords compare normally and legacy comparison is not a prefix match', async () => {
  const hash = await bcrypt.hash('correct-password', 4)
  const user = { id: 'student-3', role: 'student', password: hash }

  assert.equal(await passwordMatches('correct-password', user, async () => {}), true)
  assert.equal(await passwordMatches('wrong-password', user, async () => {}), false)
  assert.equal(legacyPasswordMatches('secret', 'secret'), true)
  assert.equal(legacyPasswordMatches('secret', 'secret-extra'), false)
})
