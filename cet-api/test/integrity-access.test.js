const test = require('node:test')
const assert = require('node:assert/strict')
const { hasIntegrityReviewerScope, canAccessIntegritySubmission } = require('../utils/integrityAccess')

const assignment = { branch: 'Worli', batch: 2026 }
const scopes = [{ branch: 'Worli', batch: 2026 }]
const submission = { studentId: 'student-1' }

test('Super Admins may review any integrity cohort', () => {
  assert.equal(hasIntegrityReviewerScope({
    role: 'admin',
    email: 'cetnova26@gmail.com',
  }, [], assignment), true)
})

test('branch administrators may review only their own branch', () => {
  const branchAdmin = {
    role: 'admin',
    status: 'approved',
    adminRole: 'ADMIN',
    branch: 'Worli',
  }
  assert.equal(hasIntegrityReviewerScope(branchAdmin, [], assignment), true)
  assert.equal(hasIntegrityReviewerScope(branchAdmin, [], { branch: 'Byculla', batch: 2026 }), false)
})

test('teachers can review only explicitly assigned branch and batch scopes', () => {
  assert.equal(hasIntegrityReviewerScope({ role: 'teacher' }, scopes, assignment), true)
  assert.equal(hasIntegrityReviewerScope({ role: 'teacher' }, scopes, { branch: 'Worli', batch: 2025 }), false)
  assert.equal(hasIntegrityReviewerScope({ role: 'teacher' }, [], assignment), false)
  assert.equal(hasIntegrityReviewerScope({ role: 'student' }, scopes, assignment), false)
})

test('students can access only their own submission; scoped reviewers can access cohort submissions', () => {
  assert.equal(canAccessIntegritySubmission({ id: 'student-1', role: 'student' }, submission, assignment, []), true)
  assert.equal(canAccessIntegritySubmission({ id: 'student-2', role: 'student' }, submission, assignment, []), false)
  assert.equal(canAccessIntegritySubmission({ id: 'teacher-1', role: 'teacher' }, submission, assignment, scopes), true)
  assert.equal(canAccessIntegritySubmission({ id: 'teacher-2', role: 'teacher' }, submission, assignment, []), false)
})
