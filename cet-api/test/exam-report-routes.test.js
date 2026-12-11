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
  startDateTime: '2026-12-01T10:00:00.000Z',
  endDateTime: '2099-12-01T13:00:00.000Z',
  studentIds: ['student-1', 'student-2'],
  mockTestId: 'test-1',
  mockTestName: 'CET Mock Test',
}
const testDefinition = { title: 'CET Mock Test', questionIds: [] }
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
  getTeacherExamReportSource: async () => ({ assignment, attempts: [], students: [], results: [] }),
  getMockTestById: async () => testDefinition,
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
