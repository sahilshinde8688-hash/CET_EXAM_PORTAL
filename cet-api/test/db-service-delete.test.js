const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

const foreignKeyError = Object.assign(new Error('Delete restricted by historical records'), { code: '23503' })
const query = {
  delete() { return this },
  eq() { return this },
  select() { return this },
  async maybeSingle() { return { data: null, error: foreignKeyError } },
}
const rpcCalls = []
const supabase = {
  from(table) {
    assert.equal(table, 'users')
    return query
  },
  async rpc(name, args) {
    rpcCalls.push({ name, args })
    return { data: true, error: null }
  },
}
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === '../config/supabase') return supabase
  return originalLoad.call(this, request, parent, isMain)
}
let db
try {
  db = require('../services/dbService')
} finally {
  Module._load = originalLoad
}

test('deleteUser surfaces foreign-key errors instead of claiming the user was deleted', async () => {
  await assert.rejects(db.deleteUser('student-1'), error => error.code === '23503')
})

test('deleteStudentAccount uses the transactional permanent-deletion function', async () => {
  const deleted = await db.deleteStudentAccount('student-2')

  assert.equal(deleted, true)
  assert.deepEqual(rpcCalls, [{
    name: 'delete_student_account',
    args: { p_user_id: 'student-2' },
  }])
})
