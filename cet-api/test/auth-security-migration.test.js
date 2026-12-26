const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const migrationPath = path.join(
  __dirname,
  '..',
  '..',
  'supabase',
  'migrations',
  '20261222000000_harden_auth_identity.sql',
)

test('authentication identity and privilege migration hardens public REST access', () => {
  const sql = fs.readFileSync(migrationPath, 'utf8')

  assert.match(sql, /WHERE u\.id = auth\.uid\(\)/)
  assert.doesNotMatch(sql, /lower\(u\.email\)/)
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.prevent_authenticated_privilege_changes/)
  assert.match(sql, /NEW\.role IS DISTINCT FROM OLD\.role/)
  assert.match(sql, /NEW\.status IS DISTINCT FROM OLD\.status/)
  assert.match(sql, /NEW\.password IS DISTINCT FROM OLD\.password/)
  assert.match(sql, /NEW\.totp_enabled IS DISTINCT FROM OLD\.totp_enabled/)
  assert.match(sql, /NEW\.admin_mfa_skipped_at IS DISTINCT FROM OLD\.admin_mfa_skipped_at/)
  assert.match(sql, /NEW\.is_locked IS DISTINCT FROM OLD\.is_locked/)
  assert.match(sql, /NEW\.locked_reason IS DISTINCT FROM OLD\.locked_reason/)
  assert.match(sql, /auth\.jwt\(\)->>'role', ''\) <> 'service_role'/)
})
