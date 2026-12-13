const test = require('node:test')
const assert = require('node:assert/strict')
const { hasIntegrityReviewerScope, canAccessIntegritySubmission } = require('../utils/integrityAccess')

const assignment = { branch: 'Worli', batch: 2026 }
const scopes = [{ branch: 'Worli', batch: 2026 }]
const submission = { studentId: 'student-1' }

test('administrators may review any integrity cohort', () => {
  assert.equal(hasIntegrityReviewerScope({ role: 'admin' }, [], assignment), true)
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
