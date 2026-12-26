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
  '20261222000100_harden_public_rls.sql',
)

test('public RLS migration removes unsafe policies and direct writes', () => {
  const sql = fs.readFileSync(migrationPath, 'utf8')

  assert.match(sql, /DROP POLICY IF EXISTS "Allow all for users"/)
  assert.match(sql, /DROP POLICY IF EXISTS "Allow all for sessions"/)
  assert.match(sql, /DROP POLICY IF EXISTS mock_attempts_branch_manage/)
  assert.match(sql, /DROP POLICY IF EXISTS test_results_branch_manage/)
  assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\.sessions/)
  assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\.users/)
  assert.match(sql, /GRANT SELECT \(/)
  assert.doesNotMatch(sql, /CREATE POLICY .*FOR ALL/)
  assert.match(sql, /CREATE POLICY branches_select/)
  assert.match(sql, /ALTER TABLE public\.branches FORCE ROW LEVEL SECURITY/)
})
