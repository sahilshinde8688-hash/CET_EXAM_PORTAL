const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

const assignmentId = 'c0d8cce1-99de-4e31-b016-a66b972eb5fb'
const attemptId = '7d333e5f-c93d-4ed1-9317-2014a18ca11a'
let assignment
let attempts
let calls

const db = {
  getMockTestAssignmentById: async () => ({ ...assignment }),
  updateMockTestAssignment: async (_id, updates, expected) => {
    if (assignment.schedulingStatus !== expected.schedulingStatus
      || assignment.startDateTime !== expected.startDateTime
      || assignment.endDateTime !== expected.endDateTime) return null
    assignment = { ...assignment, ...updates }
    return { ...assignment }
  },
  getMockTestAttempts: async () => attempts.map(attempt => ({ ...attempt })),
  expireMockTestAttempt: async (id, submittedAt, timeSpent) => {
    const target = attempts.find(attempt => attempt._id === id && attempt.status === 'in_progress')
    if (!target) return null
    Object.assign(target, { status: 'expired', submittedAt, timeSpent })
    calls.push(`submit:${id}`)
    return { ...target }
  },
  getMockTestAttemptById: async id => ({ ...attempts.find(attempt => attempt._id === id) }),
}

const pass = (_req, _res, next) => next()
const notifications = {
  sendAssignmentCompletionNotifications: async id => {
    calls.push(`email:${id}`)
    return { queued: 1, skipped: 0, failed: 0 }
  },
}
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === '../services/dbService') return db
  if (request === '../middleware/auth') return { protect: pass, adminOnly: pass }
  if (request === '../middleware/rateLimit') return { apiLimiter: pass }
  if (request === '../middleware/csrf') return { validateCsrfToken: pass }
  if (request === '../services/mockTestEvaluation') {
    return {
      evaluateMockTestAttempt: async () => ({}),
      evaluateAndSaveMockTestAttempt: async attempt => {
        calls.push(`score:${attempt._id}`)
        const target = attempts.find(candidate => candidate._id === attempt._id)
        target.resultId = `result:${attempt._id}`
        return { attempt: { ...target }, result: { _id: target.resultId } }
      },
    }
  }
  if (request === '../services/emailNotificationService') return notifications
  if (request === '../utils/adminRoles') return { getAuthorizedAdminBranch: () => null }
  return originalLoad.call(this, request, parent, isMain)
}

let adminRouter
try {
  ;({ adminRouter } = require('../routes/mockTestAssignmentRoutes'))
} finally {
  Module._load = originalLoad
}

const completeHandler = adminRouter.stack
  .find(layer => layer.route?.path === '/assignments/:id/complete' && layer.route.methods.post)
  .route.stack.at(-1).handle

const reset = (startsAt = new Date(Date.now() - 60_000).toISOString()) => {
  assignment = {
    _id: assignmentId,
    status: 'active',
    visibility: 'available',
    schedulingStatus: 'active',
    startDateTime: startsAt,
    endDateTime: new Date(Date.now() + 60_000).toISOString(),
    expiredAt: null,
    duration: 30,
    studentIds: ['student-1'],
  }
  attempts = [{
    _id: attemptId,
    assignmentId,
    studentId: 'student-1',
    startedAt: new Date(Date.now() - 30_000).toISOString(),
    status: 'in_progress',
    resultId: null,
  }]
  calls = []
}

const request = async () => {
  const response = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }
  await completeHandler({
    params: { id: assignmentId },
    user: { id: 'admin-1', role: 'admin' },
  }, response)
  return response
}

test('admin completion closes the assignment, scores saved active attempts, then queues individual emails', async () => {
  reset()

  const response = await request()

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.assignment.schedulingStatus, 'expired')
  assert.ok(Date.parse(response.body.assignment.endDateTime) <= Date.now())
  assert.equal(attempts[0].status, 'expired')
  assert.equal(attempts[0].resultId, `result:${attemptId}`)
  assert.deepEqual(calls, [`submit:${attemptId}`, `score:${attemptId}`, `email:${assignmentId}`])
  assert.deepEqual(response.body.emailSummary, { queued: 1, skipped: 0, failed: 0 })
})

test('a test cannot be completed before its scheduled start', async () => {
  reset(new Date(Date.now() + 60_000).toISOString())

  const response = await request()

  assert.equal(response.statusCode, 409)
  assert.equal(assignment.schedulingStatus, 'active')
  assert.deepEqual(calls, [])
})
