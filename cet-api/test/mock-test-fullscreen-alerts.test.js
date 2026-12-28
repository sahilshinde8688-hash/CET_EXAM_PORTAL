const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

const studentId = 'c0d8cce1-99de-4e31-b016-a66b972eb5fb'
const attemptId = '7d333e5f-c93d-4ed1-9317-2014a18ca11a'
const assignmentId = 'e4e93a81-529a-4785-8e14-18b5f7c7c24e'

let attempt
let assignment
let savedEvent
let savedIntegrityEvent
let fullscreenEvents

const db = {
  getMockTestAttemptById: async () => ({ ...attempt }),
  getMockTestAssignmentById: async () => ({ ...assignment }),
  getUserBranchesByIds: async ids => Object.fromEntries(ids.map(id => [String(id), 'Worli'])),
  createMockTestFullscreenExitEvent: async event => {
    savedEvent = event
    return { ...event, id: 'event-1', occurredAt: new Date().toISOString() }
  },
  updateMockTestAttempt: async (_id, update) => {
    attempt = { ...attempt, ...update }
    return { ...attempt }
  },
  recordMockTestIntegrityEvent: async event => {
    savedEvent = event
    savedIntegrityEvent = event
    return {
      event: { id: 'integrity-event-1', ...event, violationNumber: event.reason === 'copy_detected' ? null : 3 },
      violationCount: 3,
      maxViolations: 3,
      autoSubmitted: false,
      outsideExamSeconds: 42,
    }
  },
  getMockTestFullscreenExitEvents: async (after, branch) => fullscreenEvents
    .filter(event => event.occurredAt > after && (!branch || event.branch === branch)),
}

const pass = (req, res, next) => next()
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === '../services/dbService') return db
  if (request === '../middleware/auth') return { protect: pass, adminOnly: pass }
  if (request === '../middleware/rateLimit') return { apiLimiter: pass }
  if (request === '../middleware/csrf') return { validateCsrfToken: pass }
  if (request === '../services/mockTestEvaluation') {
    return { evaluateAndSaveMockTestAttempt: async () => {}, evaluateMockTestAttempt: async () => ({}) }
  }
  if (request === '../utils/mockTestSchedule') return { getMockTestScheduleState: () => 'active' }
  if (request === '../services/emailNotificationService') return {}
  if (request === '../utils/adminRoles') {
    return { getAuthorizedAdminBranch: user => user.branch || null }
  }
  return originalLoad.call(this, request, parent, isMain)
}

let adminRouter
let studentRouter
try {
  ;({ adminRouter, studentRouter } = require('../routes/mockTestAssignmentRoutes'))
} finally {
  Module._load = originalLoad
}

const studentEventHandler = studentRouter.stack
  .find(layer => layer.route?.path === '/attempts/:attemptId/fullscreen-exit' && layer.route.methods.post)
  .route.stack.at(-1).handle
const studentIntegrityEventHandler = studentRouter.stack
  .find(layer => layer.route?.path === '/attempts/:attemptId/integrity-event' && layer.route.methods.post)
  .route.stack.at(-1).handle
const adminEventsHandler = adminRouter.stack
  .find(layer => layer.route?.path === '/fullscreen-exit-events' && layer.route.methods.get)
  .route.stack.at(-1).handle

const resetState = () => {
  attempt = { _id: attemptId, assignmentId, studentId, status: 'in_progress' }
  assignment = {
    _id: assignmentId,
    status: 'active',
    studentIds: [studentId],
    mockTestName: 'Physics mock test',
  }
  savedEvent = null
  savedIntegrityEvent = null
  fullscreenEvents = []
}

const makeResponse = () => ({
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

const reportExit = async ({ userId = studentId, reason = 'app_background' } = {}) => {
  const response = makeResponse()
  await studentEventHandler({
    params: { attemptId },
    user: { id: userId, name: 'Student One', role: 'student' },
    body: { reason },
  }, response)
  return response
}

test('records a fullscreen exit for the student’s active exam attempt', async () => {
  resetState()

  const response = await reportExit({ reason: 'system_ui_visible' })

  assert.equal(response.statusCode, 201)
  assert.equal(response.body.success, true)
  assert.equal(savedEvent.studentId, studentId)
  assert.equal(savedEvent.attemptId, attemptId)
  assert.equal(savedEvent.assignmentId, assignmentId)
  assert.equal(savedEvent.studentName, 'Student One')
  assert.equal(savedEvent.examName, 'Physics mock test')
  assert.equal(savedEvent.branch, 'Worli')
  assert.equal(savedEvent.reason, 'system_ui_visible')
})

test('does not record fullscreen exits for another student or an invalid reason', async () => {
  resetState()

  const wrongStudentResponse = await reportExit({ userId: '5c87ca0d-395a-41f9-8be3-82a79837e12a' })
  const invalidReasonResponse = await reportExit({ reason: 'copied_answers' })

  assert.equal(wrongStudentResponse.statusCode, 404)
  assert.equal(invalidReasonResponse.statusCode, 400)
  assert.equal(savedEvent, null)
})

test('records integrity events with a server-owned violation count and the latest saved answers', async () => {
  resetState()
  attempt.questionIds = ['question-1']
  attempt.optionOrders = { 'question-1': [0, 1, 2, 3] }
  const response = makeResponse()

  await studentIntegrityEventHandler({
    params: { attemptId },
    user: { id: studentId, name: 'Student One', role: 'student' },
    body: {
      eventId: '4a7b138d-f28e-4d1f-99a2-16d6c68b9a2c',
      reason: 'screenshot_detected',
      answers: { 'question-1': 2 },
      occurredAt: new Date().toISOString(),
    },
  }, response)

  assert.equal(response.statusCode, 201)
  assert.equal(savedIntegrityEvent.reason, 'screenshot_detected')
  assert.equal(savedIntegrityEvent.eventId, '4a7b138d-f28e-4d1f-99a2-16d6c68b9a2c')
  assert.deepEqual(savedIntegrityEvent.answers, { 'question-1': 2 })
  assert.equal(response.body.violationCount, 3)
  assert.equal(response.body.maxViolations, 3)
  assert.equal(response.body.outsideExamSeconds, 42)
})

test('records copy attempts as alerts without adding a violation', async () => {
  resetState()
  const response = makeResponse()

  await studentIntegrityEventHandler({
    params: { attemptId },
    user: { id: studentId, name: 'Student One', role: 'student' },
    body: {
      eventId: '6a5105c3-82db-49d6-87c3-76fc62e51f5f',
      reason: 'copy_detected',
      occurredAt: new Date().toISOString(),
    },
  }, response)

  assert.equal(response.statusCode, 201)
  assert.equal(savedIntegrityEvent.reason, 'copy_detected')
  assert.equal(response.body.event.violationNumber, null)
  assert.equal(response.body.violationCount, 3)
  assert.equal(response.body.autoSubmitted, false)
})

test('rejects invalid integrity event reasons without recording the event', async () => {
  resetState()
  const response = makeResponse()

  await studentIntegrityEventHandler({
    params: { attemptId },
    user: { id: studentId, name: 'Student One', role: 'student' },
    body: {
      eventId: '4a7b138d-f28e-4d1f-99a2-16d6c68b9a2c',
      reason: 'answer_exported',
      answers: {},
      occurredAt: new Date().toISOString(),
    },
  }, response)

  assert.equal(response.statusCode, 400)
  assert.equal(savedIntegrityEvent, null)
})

test('returns only fullscreen alerts for the administrator’s branch', async () => {
  resetState()
  const occurredAt = new Date().toISOString()
  fullscreenEvents = [
    { id: 'event-worli', branch: 'Worli', occurredAt },
    { id: 'event-byculla', branch: 'Byculla', occurredAt },
  ]
  const response = makeResponse()

  await adminEventsHandler({
    query: { after: new Date(Date.now() - 1000).toISOString() },
    user: { id: 'admin-1', branch: 'Worli', role: 'admin' },
  }, response)

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.events.map(event => event.id), ['event-worli'])
})
