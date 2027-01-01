const express = require('express')
const router = express.Router()
const db = require('../services/dbService')
const notifications = require('../services/notificationService')
const { apiLimiter } = require('../middleware/rateLimit')
const authMiddleware = require('../middleware/auth')
const { protect, adminOnly } = authMiddleware
const optionalAuth = authMiddleware.optionalAuth || ((req, res, next) => next())
const { validateCsrfToken } = require('../middleware/csrf')
const { MAX_MOCK_TEST_QUESTIONS, exceedsMockTestQuestionLimit } = require('../utils/mockTestQuestionLimit')
const { getAuthorizedAdminBranch, isSuperAdminUser } = require('../utils/adminRoles')

const requireAdminQuery = (req, res, next) => {
  if (req.query.admin !== 'true') return next()
  return protect(req, res, () => adminOnly(req, res, next))
}

// GET all mock tests
router.get('/', optionalAuth, requireAdminQuery, apiLimiter, async (req, res) => {
  try {
    const isAdminRequest = req.query.admin === 'true'
    const activatedTests = await db.activateDueScheduledMockTests()
    for (const test of activatedTests) {
      console.info(`[mock-test-schedule] Activated due mock test ${test.id} (${test.title}) during catalog request`)
    }
    const filters = isAdminRequest
      ? req.query
      : { ...req.query, status: 'active' }
    if (isAdminRequest) {
      const authorizedBranch = getAuthorizedAdminBranch(req.user)
      if (authorizedBranch) filters.branch = authorizedBranch
    } else if (req.user?.role === 'student' && req.user.branch) {
      filters.branch = req.user.branch
    }
    const tests = await db.getMockTests(filters)
    if (isAdminRequest) return res.json(tests)
    const assignments = await db.getMockTestAssignments()
    const assignedTestIds = new Set(assignments
      .filter(assignment => assignment.status === 'active')
      .map(assignment => assignment.mockTestId))
    const now = Date.now()
    return res.json(tests.filter(test => {
      const endsAt = test.config?.endsAt ? Date.parse(test.config.endsAt) : Number.NaN
      return !assignedTestIds.has(test._id)
        && (!Number.isFinite(endsAt) || endsAt > now)
    }))
  } catch (err) {
    console.error('Failed to load mock tests:', err)
    res.status(500).json({ success: false, message: 'Failed to load mock tests' })
  }
})

// GET single mock test
router.get('/:id', optionalAuth, requireAdminQuery, apiLimiter, async (req, res) => {
  try {
    const activated = await db.activateScheduledMockTest(req.params.id)
    if (activated) {
      console.info(`[mock-test-schedule] Activated due mock test ${activated.id} (${activated.title}) during detail request`)
    }
    const test = await db.getMockTestById(req.params.id)
    if (req.query.admin === 'true') {
      const authorizedBranch = getAuthorizedAdminBranch(req.user)
      if (authorizedBranch && test?.branchId && req.user.branchId && test.branchId !== req.user.branchId) {
        return res.status(403).json({ success: false, message: 'Access denied: mock test belongs to another branch.' })
      }
    } else if (req.user?.role === 'student' && test?.branchId
      && req.user.branchId && test.branchId !== req.user.branchId) {
      return res.status(403).json({ success: false, message: 'This exam is not assigned to your branch.' })
    }
    const assignedOnly = req.query.admin !== 'true'
      && (await db.getMockTestAssignments()).some(assignment =>
        assignment.status === 'active' && assignment.mockTestId === req.params.id)
    const endsAt = test?.config?.endsAt ? Date.parse(test.config.endsAt) : Number.NaN
    if (!test || assignedOnly
      || (test.status !== 'active' && req.query.admin !== 'true')
      || (req.query.admin !== 'true' && Number.isFinite(endsAt) && endsAt <= Date.now())) {
      return res.status(404).json({ success: false, message: 'This mock test is not published or is no longer available.' })
    }
    res.json(test)
  } catch (err) {
    console.error('Failed to load mock test:', err)
    res.status(500).json({ success: false, message: 'Failed to load mock test' })
  }
})

// CREATE mock test — ADMIN ONLY
router.post('/', protect, adminOnly, validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const { title, subject, questions, duration, difficulty } = req.body
    const status = req.body.status || 'draft'
    if (exceedsMockTestQuestionLimit(req.body)) {
      return res.status(400).json({
        success: false,
        message: `A test can contain no more than ${MAX_MOCK_TEST_QUESTIONS} questions.`,
      })
    }
    if (
      typeof title !== 'string' || !title.trim()
      || typeof subject !== 'string' || !subject.trim()
      || !Number.isInteger(Number(questions)) || Number(questions) < 0
      || (status !== 'draft' && Number(questions) < 1)
      || !Number.isInteger(Number(duration)) || Number(duration) < 1
      || !Number.isInteger(Number(req.body.maxAttempts)) || Number(req.body.maxAttempts) < 1
      || !['Easy', 'Medium', 'Hard'].includes(difficulty)
    ) {
      return res.status(400).json({ success: false, message: 'Enter a test title and subject, positive question count, duration, and attempt limit, and a valid difficulty.' })
    }

    const test = await db.createMockTest({
      ...req.body,
      branch: isSuperAdminUser(req.user)
        ? (req.body.branch || req.user.branch)
        : getAuthorizedAdminBranch(req.user),
      createdBy: req.user.name || req.user.email,
    })
    await notifications.notifyAdminActivity({
      branch: test.branch || req.body.branch,
      title: 'New test created',
      message: `${test.title} was created by ${req.user.name || req.user.email}.`,
      targetPage: 'mocktests',
      targetType: 'mock_test',
      targetId: test._id,
      dedupeKey: `mock-test:${test._id}:created`,
    }).catch(error => console.error('[notifications] Could not notify admins of test creation:', error.message))
    res.status(201).json(test)
  } catch (err) {
    console.error('Failed to create mock test:', err)
    const missingMockTestSchema = ['PGRST204', '42703'].includes(err?.code)
      && /exam_type|max_attempts|config/.test(String(err?.message || ''))
    if (missingMockTestSchema) {
      return res.status(503).json({
        success: false,
        message: 'The database is missing fields required for mock tests. Apply all Supabase migrations, including 20261007_mock_test_assignments.sql, 20261008_mock_test_attempt_limits.sql, and 20261108_mock_test_configuration.sql, then retry.',
      })
    }
    res.status(500).json({ success: false, message: 'The mock test could not be saved. Please retry; if this continues, contact the administrator.' })
  }
})

// UPDATE mock test — ADMIN ONLY
router.put('/:id', protect, adminOnly, validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const authorizedBranch = getAuthorizedAdminBranch(req.user)
    if (authorizedBranch) {
      const existing = await db.getMockTestById(req.params.id)
      if (!existing) return res.status(404).json({ success: false, message: 'Mock test not found.' })
      if (existing.branchId && req.user.branchId && existing.branchId !== req.user.branchId) {
        return res.status(403).json({ success: false, message: 'Access denied: mock test belongs to another branch.' })
      }
    }
    if (exceedsMockTestQuestionLimit(req.body)) {
      return res.status(400).json({
        success: false,
        message: `A test can contain no more than ${MAX_MOCK_TEST_QUESTIONS} questions.`,
      })
    }
    if (req.body.maxAttempts !== undefined
      && (!Number.isInteger(Number(req.body.maxAttempts)) || Number(req.body.maxAttempts) < 1)) {
      return res.status(400).json({ success: false, message: 'Maximum attempts must be a whole number greater than zero.' })
    }
    const updated = await db.updateMockTest(req.params.id, req.body)
    res.json(updated)
  } catch (err) {
    if (err?.code === '23514') {
      return res.status(400).json({
        success: false,
        message: `A test can contain no more than ${MAX_MOCK_TEST_QUESTIONS} questions.`,
      })
    }
    if (['PGRST204', '42703'].includes(err?.code)
      && /max_attempts|config/.test(String(err?.message || ''))) {
      return res.status(503).json({
        success: false,
        message: 'Mock-test settings are not installed in the database yet. Apply all Supabase migrations, including 20261008_mock_test_attempt_limits.sql and 20261108_mock_test_configuration.sql.',
      })
    }
    res.status(400).json({ success: false, message: 'Failed to update test' })
  }
})

// DELETE mock test — ADMIN ONLY
router.delete('/:id', protect, adminOnly, validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const authorizedBranch = getAuthorizedAdminBranch(req.user)
    if (authorizedBranch) {
      const existing = await db.getMockTestById(req.params.id)
      if (!existing) return res.status(404).json({ success: false, message: 'Mock test not found.' })
      if (existing.branchId && req.user.branchId && existing.branchId !== req.user.branchId) {
        return res.status(403).json({ success: false, message: 'Access denied: mock test belongs to another branch.' })
      }
    }
    const deleted = await db.deleteMockTest(req.params.id)
    if (!deleted) return res.status(404).json({ success: false, message: 'Mock test not found.' })
    console.info(`[mock-test] Permanently deleted ${req.params.id} and its attempts and results`)
    return res.json({
      success: true,
      message: 'Mock test, schedules, attempts, and results permanently deleted.',
    })
  } catch (err) {
    console.error('Failed to delete mock test and its data:', err)
    if (['PGRST202', '42883'].includes(err?.code)) {
      return res.status(503).json({
        success: false,
        message: 'Permanent mock-test deletion is not installed in the database yet. Apply supabase/migrations/20261010_delete_mock_test_and_results.sql, then retry.',
      })
    }
    res.status(400).json({ success: false, message: 'Delete failed. The test or its schedules may have changed; refresh and retry.' })
  }
})

module.exports = router