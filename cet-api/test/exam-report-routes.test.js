const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

const assignmentId = '8a218f10-8f95-4c5a-8d12-2a7ea8dbd260'
const standaloneTestId = '47dd39b1-29c8-4d2a-8c75-a51789a31b22'
const assignedTestId = 'test-1'
const assignment = {
  _id: assignmentId,
  status: 'active',
  visibility: 'students',
  schedulingStatus: 'active',
  branch: 'Worli',
  startDateTime: '2026-12-01T10:00:00.000Z',
  endDateTime: '2099-12-01T13:00:00.000Z',
  studentIds: ['student-1', 'student-2'],
  mockTestId: 'test-1',
  mockTestName: 'CET Mock Test',
}
const testDefinition = { _id: assignedTestId, title: 'CET Mock Test', questionIds: [] }
const standaloneTest = { _id: standaloneTestId, title: 'Public Mock Test', questionIds: [], status: 'active' }
const standaloneSource = {
  test: standaloneTest,
  attempts: [{ _id: 'result-1', studentId: 'student-1', resultId: 'result-1', attemptNumber: 1, status: 'submitted' }],
  students: [{ id: 'student-1', name: 'Student One' }],
  results: [{ _id: 'result-1', userId: 'student-1', mockTestAttemptId: 'result-1', score: 18, totalMarks: 20, attemptedAt: '2026-12-01T12:00:00.000Z' }],
}
let standaloneResultsAvailable = false
const db = {
  getMockTestAssignments: async () => [assignment],
  getMockTestAssignmentById: async () => assignment,
  getExamReportResultsPage: async () => ({ results: [], total: 0, page: 1, pageSize: 25, summary: {} }),
  findUserById: async id => ({ id, name: 'Student One', branch: 'Worli' }),
  getMockTestAttemptById: async () => ({
    assignmentId,
    mockTestId: assignedTestId,
    studentId: 'student-1',
    status: 'submitted',
    resultId: null,
  }),
  subscribeToTestResults: () => ({}),
  removeTestResultsSubscription: async () => {},
  getTeacherExamReportSource: async () => ({ assignment, attempts: [], students: [], results: [] }),
  getMockTestById: async () => testDefinition,
  getUserBranchesByIds: async ids => Object.fromEntries(ids.map(id => [String(id), 'Worli'])),
  getMockTests: async () => [standaloneTest, { ...standaloneTest, _id: assignedTestId }],
  getStandaloneMockTestReportSource: async testId => testId === standaloneTestId && standaloneResultsAvailable ? standaloneSource : null,
  getQuestions: async () => [],
}
const reportService = {
  createTeacherExamReport: ({ assignment: reportAssignment, now }) => ({
    status: 'ready',
    assignmentId: reportAssignment._id,
    examName: reportAssignment.mockTestName,
    classBatch: reportAssignment.branch,
    generatedAt: now.toISOString(),
    isFinal: false,
    exam: { name: reportAssignment.mockTestName, classBatch: reportAssignment.branch || 'Batch 12', endDateTime: reportAssignment.endDateTime, maximumMarks: 40 },
    summary: { appeared: 1, averageScore: 30, notYetCompleted: reportAssignment.isStandalone ? 0 : 1 },
  }),
}
const pass = (req, res, next) => next()
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === '../services/dbService') return db
  if (request === '../services/teacherExamReport') return reportService
  if (request === '../middleware/auth') return { protect: pass, adminOnly: pass }
  if (request === '../middleware/rateLimit') return { apiLimiter: pass }
  if (request === '../middleware/csrf') return { validateCsrfToken: pass }
  return originalLoad.call(this, request, parent, isMain)
}

let routes
try {
  routes = require('../routes/examReportRoutes')
} finally {
  Module._load = originalLoad
}

const listHandler = routes.stack
  .find(layer => layer.route?.path === '/' && layer.route.methods.get)
  .route.stack.at(-1).handle
const detailHandler = routes.stack
  .find(layer => layer.route?.path === '/:assignmentId' && layer.route.methods.get)
  .route.stack.at(-1).handle
const resultsHandler = routes.stack
  .find(layer => layer.route?.path === '/:assignmentId/results' && layer.route.methods.get)
  .route.stack.at(-1).handle
const streamHandler = routes.stack
  .find(layer => layer.route?.path === '/:assignmentId/stream' && layer.route.methods.get)
  .route.stack.at(-1).handle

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

test('lists and serves a live report before the assignment closes', async () => {
  const listResponse = makeResponse()
  await listHandler({}, listResponse)

  assert.equal(listResponse.statusCode, 200)
  assert.equal(listResponse.body.reports.length, 1)
  assert.equal(listResponse.body.reports[0].isFinal, false)
  assert.equal(listResponse.body.reports[0].appearedStudents, 1)
  assert.equal(listResponse.body.reports[0].notYetCompleted, 1)

  const detailResponse = makeResponse()
  await detailHandler({ params: { assignmentId } }, detailResponse)

  assert.equal(detailResponse.statusCode, 200)
  assert.equal(detailResponse.body.report.status, 'ready')
  assert.equal(detailResponse.body.report.isFinal, false)
})

test('lists standalone test reports as soon as results exist without duplicating assigned tests', async () => {
  standaloneResultsAvailable = true
  const response = makeResponse()
  await listHandler({}, response)
  standaloneResultsAvailable = false

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.reports.map(report => report.assignmentId), [assignmentId, `test:${standaloneTestId}`])
  assert.equal(response.body.reports[1].classBatch, 'All test takers')
  assert.equal(response.body.reports[1].appearedStudents, 1)
  assert.equal(response.body.reports[1].isFinal, false)
})

test('serves standalone report details using the prefixed test identifier', async () => {
  standaloneResultsAvailable = true
  const detailHandler = routes.stack
    .find(layer => layer.route?.path === '/:assignmentId' && layer.route.methods.get)
    .route.stack.at(-1).handle
  const response = makeResponse()
  await detailHandler({ params: { assignmentId: `test:${standaloneTestId}` } }, response)
  standaloneResultsAvailable = false

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.report.assignmentId, `test:${standaloneTestId}`)
})

test('limits branch-admin result queries to their assigned branch', async () => {
  let query
  db.getExamReportResultsPage = async options => {
    query = options
    return { results: [], total: 0, page: options.page, pageSize: options.pageSize, summary: {} }
  }
  const user = { role: 'admin', status: 'approved', adminRole: 'ADMIN', branch: 'Worli', branchId: 'branch-worli' }
  const response = makeResponse()
  await resultsHandler({
    params: { assignmentId },
    query: { page: '2', pageSize: '10' },
    user,
  }, response)

  assert.equal(response.statusCode, 200)
  assert.equal(query.branch, 'Worli')
  assert.equal(query.page, 2)
  assert.equal(query.pageSize, 10)

  const denied = makeResponse()
  await resultsHandler({
    params: { assignmentId },
    query: { branch: 'Byculla' },
    user,
  }, denied)
  assert.equal(denied.statusCode, 403)

  assignment.branch = null
  db.getUserBranchesByIds = async ids => Object.fromEntries(ids.map(id => [String(id), 'Worli']))
  const branchScoped = makeResponse()
  await resultsHandler({
    params: { assignmentId },
    query: {},
    user,
  }, branchScoped)
  assert.equal(branchScoped.statusCode, 200)
  assert.equal(query.branch, 'Worli')

  db.getUserBranchesByIds = async ids => Object.fromEntries(ids.map((id, index) => [String(id), index ? 'Byculla' : 'Worli']))
  const mixedBranches = makeResponse()
  await resultsHandler({
    params: { assignmentId },
    query: {},
    user,
  }, mixedBranches)
  assert.equal(mixedBranches.statusCode, 404)
  assignment.branch = 'Worli'
  db.getUserBranchesByIds = async ids => Object.fromEntries(ids.map(id => [String(id), 'Worli']))
})

test('forwards a linked result before the attempt result_id update and filters other branches', async () => {
  let onChange
  db.subscribeToTestResults = handler => {
    onChange = handler
    return { id: 'report-channel' }
  }
  const writes = []
  let close
  const response = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    status(code) { this.statusCode = code; return this },
    set() { return this },
    flushHeaders() { this.headersSent = true },
    write(value) { writes.push(value) },
  }
  try {
    await streamHandler({
      params: { assignmentId },
      query: {},
      user: { role: 'admin', status: 'approved', adminRole: 'ADMIN', branch: 'Worli', branchId: 'branch-worli' },
      on(event, handler) { if (event === 'close') close = handler },
    }, response)

    await onChange({ new: {
      id: 'result-1',
      user_id: 'student-1',
      mock_test_id: assignedTestId,
      mock_test_attempt_id: 'attempt-1',
      test_name: 'CET Mock Test',
      score: 78,
      total_marks: 100,
      attempted_at: '2026-12-01T12:00:00.000Z',
    } })
    assert.equal(writes.some(value => value.includes('event: submission')), true)

    db.findUserById = async id => ({ id, name: 'Student Two', branch: 'Byculla' })
    await onChange({ new: {
      id: 'result-2',
      user_id: 'student-2',
      mock_test_id: assignedTestId,
      mock_test_attempt_id: 'attempt-2',
      test_name: 'CET Mock Test',
      score: 90,
      total_marks: 100,
    } })
    assert.equal(writes.filter(value => value.includes('event: submission')).length, 1)
  } finally {
    close?.()
  }
})
