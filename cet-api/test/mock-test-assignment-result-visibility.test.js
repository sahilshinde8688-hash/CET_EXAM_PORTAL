const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

const studentId = 'c0d8cce1-99de-4e31-b016-a66b972eb5fb'
const attemptId = '7d333e5f-c93d-4ed1-9317-2014a18ca11a'
const assignmentId = 'e4e93a81-529a-4785-8e14-18b5f7c7c24e'
const questionId = 'b22a3579-5b74-4d38-9ee3-8db3d52a9a60'

let assignment
let attempt
let savedResult
let emailNotificationsSent
let recoveryCount
let resultCreationError
let assignmentsForStudent
let assignmentStudentBranch
let testForStudentAssignment
let questionsForStudentAssignment
let attemptsForStudentAssignment

const db = {
  getMockTestAttemptById: async () => ({ ...attempt }),
  getMockTestAssignmentById: async () => ({ ...assignment }),
  getMockTestAssignments: async () => assignmentsForStudent,
  getMockTestAttempts: async (_assignmentId, targetStudentId) => targetStudentId ? attemptsForStudentAssignment : [],
  getUserBranchesByIds: async ids => Object.fromEntries(ids.map(id => [String(id), assignmentStudentBranch])),
  getMockTestById: async () => testForStudentAssignment,
  getTestResultById: async () => savedResult,
  getQuestions: async () => questionsForStudentAssignment || [{
    _id: questionId,
    subject: 'Mathematics',
    marks: 2,
    negativeMarks: 0.5,
    correctIndex: 0,
    options: ['Correct', 'Incorrect'],
  }],
  claimMockTestAttemptSubmission: async (id, userId, updates) => {
    if (id !== attemptId || userId !== studentId || attempt.status !== 'in_progress') return null
    attempt = { ...attempt, ...updates, status: 'submitted' }
    return { ...attempt }
  },
  createTestResult: async result => {
    if (resultCreationError) throw resultCreationError
    savedResult = { ...result, _id: 'result-1' }
    return { ...savedResult }
  },
  updateMockTestAttempt: async (id, updates) => {
    assert.equal(id, attemptId)
    attempt = { ...attempt, ...updates }
    return { ...attempt }
  },
}

const pass = (req, res, next) => next()
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === '../services/dbService') return db
  if (request === '../middleware/auth') return { protect: pass, adminOnly: pass }
  if (request === '../middleware/rateLimit') return { apiLimiter: pass }
  if (request === '../middleware/csrf') return { validateCsrfToken: pass }
  if (request === '../services/mockTestEvaluation') {
    return {
      evaluateMockTestAttempt: async (targetAttempt, targetAssignment) => {
        const selected = targetAttempt.answers[questionId]
        const correct = selected === 0 ? 1 : 0
        const incorrect = selected === undefined || selected === null ? 0 : 1 - correct
        const score = correct ? 2 : 0
        return {
          userId: targetAttempt.studentId,
          testName: targetAssignment.mockTestName,
          subject: 'Mock Test',
          score,
          totalMarks: 2,
          percentile: score * 50,
          duration: targetAttempt.timeSpent,
          correct,
          incorrect,
          unanswered: 1 - correct - incorrect,
          totalQuestions: 1,
          subjectWiseScores: [{ subject: 'Mathematics', score, maxScore: 2, percentage: score * 50 }],
          answers: { [questionId]: selected },
          questionIds: [questionId],
          mockTestAttemptId: targetAttempt._id,
        }
      },
      evaluateAndSaveMockTestAttempt: async targetAttempt => {
        recoveryCount += 1
        attempt = { ...targetAttempt, score: savedResult.score, resultId: savedResult._id }
        return { result: { ...savedResult }, attempt: { ...attempt } }
      },
    }
  }
  if (request === '../services/emailNotificationService') {
    return {
      sendSavedResultNotifications: async () => { emailNotificationsSent += 1 },
    }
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

const submitHandler = studentRouter.stack
  .find(layer => layer.route?.path === '/attempts/:attemptId/submit' && layer.route.methods.post)
  .route.stack.at(-1).handle
const assignedHandler = studentRouter.stack
  .find(layer => layer.route?.path === '/assigned' && layer.route.methods.get)
  .route.stack.at(-1).handle
const adminAssignmentsHandler = adminRouter.stack
  .find(layer => layer.route?.path === '/assignments' && layer.route.methods.get)
  .route.stack.at(-1).handle

const resetState = ({ resultVisibility = 'hidden', attemptStatus = 'in_progress' } = {}) => {
  assignment = {
    _id: assignmentId,
    status: 'active',
    studentIds: [studentId],
    mockTestName: 'CET practice',
    duration: 60,
    endDateTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    schedulingStatus: 'active',
    resultVisibility,
  }
  attempt = {
    _id: attemptId,
    assignmentId,
    studentId,
    startedAt: new Date(Date.now() - 15_000).toISOString(),
    status: attemptStatus,
    score: 2,
    resultId: attemptStatus === 'submitted' ? 'result-1' : null,
    answers: {},
    questionIds: [questionId],
    optionOrders: { [questionId]: [0, 1] },
    timeSpent: 0,
  }
  savedResult = {
    _id: 'result-1',
    userId: studentId,
    score: 2,
    totalMarks: 2,
    mockTestAttemptId: attemptId,
  }
  emailNotificationsSent = 0
  recoveryCount = 0
  resultCreationError = null
  assignmentsForStudent = []
  assignmentStudentBranch = 'Worli'
  testForStudentAssignment = null
  questionsForStudentAssignment = null
  attemptsForStudentAssignment = []
}

const submit = async () => {
  const response = {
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
  }
  await submitHandler({
    params: { attemptId },
    user: { id: studentId, role: 'student' },
    body: { answers: { [questionId]: 0 } },
  }, response)
  return response
}

const listAssigned = async () => {
  const response = {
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
  }
  await assignedHandler({ user: { id: studentId, role: 'student' } }, response)
  return response
}

test('student assigned tests include chapter names, question count, and total marks', async () => {
  resetState()
  assignmentsForStudent = [{
    ...assignment,
    mockTestId: 'mock-test-1',
    startDateTime: new Date(Date.now() - 60_000).toISOString(),
    endDateTime: new Date(Date.now() + 60_000).toISOString(),
    visibility: 'available',
    attemptLimit: 2,
  }]
  testForStudentAssignment = {
    subject: 'Chemistry',
    examType: 'CET',
    config: { chapters: ['Chemical Bonding'] },
    questionIds: ['question-1', 'question-2'],
  }
  questionsForStudentAssignment = [
    { _id: 'question-1', chapter: 'Chemical Bonding', marks: 1 },
    { _id: 'question-2', chapter: 'Periodic Table', marks: 1 },
  ]

  const response = await listAssigned()

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.assignments[0].chapters, ['Chemical Bonding', 'Periodic Table'])
  assert.equal(response.body.assignments[0].questionCount, 2)
  assert.equal(response.body.assignments[0].totalMarks, 2)
})

test('branch admins only see branchless assignments whose entire recipient set is in their branch', async () => {
  resetState()
  assignmentsForStudent = [{
    ...assignment,
    branch: null,
    studentIds: [studentId],
    startDateTime: new Date(Date.now() - 60_000).toISOString(),
    endDateTime: new Date(Date.now() + 60_000).toISOString(),
    visibility: 'available',
  }]
  const response = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }
  const request = {
    user: { role: 'admin', status: 'approved', adminRole: 'ADMIN', branch: 'Worli' },
  }
  await adminAssignmentsHandler(request, response)
  assert.equal(response.statusCode, 200)
  assert.equal(response.body.assignments.length, 1)

  assignmentStudentBranch = 'Byculla'
  const denied = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }
  await adminAssignmentsHandler(request, denied)
  assert.equal(denied.statusCode, 200)
  assert.equal(denied.body.assignments.length, 0)
})

test('hidden results stay hidden in the attempt response and result emails', async () => {
  resetState({ resultVisibility: 'hidden' })

  const response = await submit()

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.result, undefined)
  assert.equal(response.body.attempt.score, undefined)
  assert.equal(response.body.attempt.resultId, undefined)
  assert.equal(emailNotificationsSent, 0)
})

test('admin-only results stay hidden in the attempt response and result emails', async () => {
  resetState({ resultVisibility: 'admin_only' })

  const response = await submit()

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.result, undefined)
  assert.equal(response.body.attempt.score, undefined)
  assert.equal(response.body.attempt.resultId, undefined)
  assert.equal(emailNotificationsSent, 0)
})

test('results configured for after-close are not returned or emailed before the assignment closes', async () => {
  resetState({ resultVisibility: 'after_close' })

  const response = await submit()

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.result, undefined)
  assert.equal(response.body.attempt.score, undefined)
  assert.equal(response.body.attempt.resultId, undefined)
  assert.equal(emailNotificationsSent, 0)
})

test('immediate result visibility returns the score and queues its notification', async () => {
  resetState({ resultVisibility: 'immediate' })

  const response = await submit()

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.result.score, 2)
  assert.equal(response.body.attempt.score, 2)
  assert.equal(response.body.attempt.resultId, 'result-1')
  assert.equal(emailNotificationsSent, 1)
})

test('retrying a hidden-result submission does not expose saved score metadata', async () => {
  resetState({ resultVisibility: 'hidden', attemptStatus: 'submitted' })

  const response = await submit()

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.result, undefined)
  assert.equal(response.body.attempt.score, undefined)
  assert.equal(response.body.attempt.resultId, undefined)
  assert.equal(emailNotificationsSent, 0)
})

test('a submitted attempt missing its result link is recovered idempotently', async () => {
  resetState({ resultVisibility: 'hidden', attemptStatus: 'submitted' })
  attempt.resultId = null

  const response = await submit()

  assert.equal(response.statusCode, 200)
  assert.equal(recoveryCount, 1)
  assert.equal(attempt.resultId, 'result-1')
  assert.equal(response.body.result, undefined)
  assert.equal(response.body.attempt.score, undefined)
  assert.equal(response.body.attempt.resultId, undefined)
})

test('a result-store failure leaves the claimed submission available for scheduler recovery', async () => {
  resetState({ resultVisibility: 'hidden' })
  resultCreationError = new Error('Temporary database error')

  const response = await submit()

  assert.equal(response.statusCode, 500)
  assert.equal(attempt.status, 'submitted')
  assert.equal(attempt.score, 2)
  assert.deepEqual(attempt.answers, { [questionId]: 0 })
})
