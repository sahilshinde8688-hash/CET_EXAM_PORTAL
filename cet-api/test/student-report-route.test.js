const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

const db = {
  findUserById: async () => null,
  deleteUser: async () => null,
  deleteStudentAccount: async () => false,
  getAllUsers: async () => [],
  updateUser: async () => null,
  getTestResultsByUserId: async () => [],
  getUsersPage: async () => ({ users: [], total: 0 }),
  getStudentRegistrationStats: async () => ({ pending: 0, approved: 0, rejected: 0 }),
  getMockTestAssignments: async () => [],
  getMockTestAttempts: async () => [],
  getQuestions: async () => [],
  getTestResultById: async () => null,
}
const originals = { ...db }
const emailNotifications = {
  createInitialTemporaryPassword: () => ({ password: 'new-temporary-password', ciphertext: 'encrypted-temporary-password' }),
  sendInitialTemporaryPassword: async () => ({ status: 'accepted' }),
  sendRejectionEmail: async () => {},
  logEmailFailure: () => {},
}
const originalEmailNotifications = { ...emailNotifications }
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === '../services/dbService') return db
  if (request === '../services/emailNotificationService') return emailNotifications
  if (request === '../config/supabase') return {}
  return originalLoad.call(this, request, parent, isMain)
}
let userRoutes
let testRoutes
let adminOnly
try {
  userRoutes = require('../routes/userRoutes')
  testRoutes = require('../routes/testRoutes')
  ;({ adminOnly } = require('../middleware/auth'))
} finally {
  Module._load = originalLoad
}
const reportRoute = userRoutes.stack.find(layer => layer.route?.path === '/:id/report').route
const reportHandler = reportRoute.stack[reportRoute.stack.length - 1].handle
const usersListRoute = userRoutes.stack.find(layer => layer.route?.path === '/').route
const usersListHandler = usersListRoute.stack[usersListRoute.stack.length - 1].handle
const profileRoute = userRoutes.stack.find(layer => layer.route?.path === '/profile').route
const profileHandler = profileRoute.stack[profileRoute.stack.length - 1].handle
const userStatsRoute = userRoutes.stack.find(layer => layer.route?.path === '/stats').route
const userStatsHandler = userStatsRoute.stack[userStatsRoute.stack.length - 1].handle
const temporaryPasswordStatusRoute = userRoutes.stack.find(layer => layer.route?.path === '/:id/temporary-password/status')
const temporaryPasswordRoute = userRoutes.stack.find(layer => layer.route?.path === '/:id/temporary-password')
const temporaryPasswordHandler = temporaryPasswordRoute.route.stack[temporaryPasswordRoute.route.stack.length - 1].handle
const deleteStudentRoute = userRoutes.stack.find(layer => layer.route?.path === '/:id' && layer.route.methods.delete).route
const deleteStudentHandler = deleteStudentRoute.stack[deleteStudentRoute.stack.length - 1].handle
const resetTemporaryPasswordRoute = userRoutes.stack.find(layer => layer.route?.path === '/:id/temporary-password/reset').route
const resetTemporaryPasswordHandler = resetTemporaryPasswordRoute.stack[resetTemporaryPasswordRoute.stack.length - 1].handle
const approveStudentRoute = userRoutes.stack.find(layer => layer.route?.path === '/:id/approve').route
const approveStudentHandler = approveStudentRoute.stack[approveStudentRoute.stack.length - 1].handle
const rejectStudentRoute = userRoutes.stack.find(layer => layer.route?.path === '/:id/reject').route
const rejectStudentHandler = rejectStudentRoute.stack[rejectStudentRoute.stack.length - 1].handle
const reviewRoute = testRoutes.stack.find(layer => layer.route?.path === '/:id/review').route
const reviewHandler = reviewRoute.stack[reviewRoute.stack.length - 1].handle
const myResultsRoute = testRoutes.stack.find(layer => layer.route?.path === '/my' && layer.route.methods.get).route
const myResultsHandler = myResultsRoute.stack[myResultsRoute.stack.length - 1].handle

const createResponse = () => ({
  statusCode: 200,
  body: null,
  status(statusCode) {
    this.statusCode = statusCode
    return this
  },
  json(body) {
    this.body = body
    return this
  },
  set(name, value) {
    this.headers = { ...this.headers, [name]: value }
    return this
  },
})

const student = { id: 'student-1', role: 'student', name: 'Riya', password: 'hidden', mhcetPassword: 'hidden' }
const superAdmin = {
  role: 'admin',
  status: 'approved',
  adminRole: 'Super Admin',
  email: 'cetnova26@gmail.com',
}
const result = {
  _id: 'result-1',
  testName: 'Assigned mock test',
  subject: 'PCM',
  mockTestId: 'mock-1',
  mockTestAttemptId: 'attempt-1',
  attemptedAt: '2026-10-15T05:00:00.000Z',
  score: 8,
  totalMarks: 10,
  duration: 600,
  correct: 1,
  incorrect: 0,
  unanswered: 0,
  totalQuestions: 1,
  questionIds: ['question-1'],
  answers: { 'question-1': 0 },
  subjectWiseScores: [],
}
const assignment = {
  _id: 'assignment-1',
  mockTestName: 'Assigned mock test',
  status: 'active',
  visibility: 'published',
  studentIds: ['student-1'],
  startDateTime: '2026-10-15T04:00:00.000Z',
  endDateTime: '2026-10-15T06:00:00.000Z',
}
const attempt = {
  _id: 'attempt-1',
  assignmentId: 'assignment-1',
  status: 'submitted',
  attemptNumber: 1,
  startedAt: '2026-10-15T04:30:00.000Z',
  submittedAt: '2026-10-15T05:00:00.000Z',
  score: 8,
  totalMarks: 10,
  resultId: 'result-1',
}

test('admin temporary-password endpoints are registered as top-level routes', () => {
  assert.ok(temporaryPasswordStatusRoute?.route)
  assert.ok(temporaryPasswordRoute?.route)
})

const restoreDb = () => Object.assign(db, originals)
const restoreEmailNotifications = () => Object.assign(emailNotifications, originalEmailNotifications)

test('paginated student list validates paging and filters before querying', async () => {
  const response = createResponse()
  await usersListHandler({ query: { page: '1', pageSize: '101' } }, response)
  assert.equal(response.statusCode, 400)

  const invalidFilterResponse = createResponse()
  await usersListHandler({ query: { page: '1', batch: 'invalid' } }, invalidFilterResponse)
  assert.equal(invalidFilterResponse.statusCode, 400)
})

test('paginated student list returns a sanitized page with database total', async t => {
  t.after(restoreDb)
  let receivedFilters
  db.getUsersPage = async filters => {
    receivedFilters = filters
    return {
      total: 51,
      users: [{
        id: 'student-1',
        role: 'student',
        name: 'Riya',
        password: 'must-not-leak',
        mhcetPassword: 'must-not-leak',
      }],
    }
  }
  const response = createResponse()
  await usersListHandler({
    query: { page: '2', pageSize: '25', status: 'approved', search: 'Riya', branch: 'Byculla', batch: '2026' },
  }, response)

  assert.equal(response.statusCode, 200)
  assert.equal(response.body.total, 51)
  assert.equal(response.body.users[0]._id, 'student-1')
  assert.equal(response.body.users[0].password, undefined)
  assert.equal(response.body.users[0].mhcetPassword, undefined)
  assert.deepEqual(receivedFilters, {
    status: 'approved',
    search: 'Riya',
    branch: 'Byculla',
    batch: 2026,
    limit: 25,
    offset: 25,
  })
})

test('registration stats use counts rather than loading every user', async t => {
  t.after(restoreDb)
  let requestedBranch = null
  db.getStudentRegistrationStats = async branch => {
    requestedBranch = branch
    return { pending: 2, approved: 10, rejected: 1 }
  }
  db.getAllUsers = async () => {
    throw new Error('registration stats must not load all users')
  }
  const response = createResponse()
  await userStatsHandler({
    user: { role: 'admin', adminRole: 'Super Admin', email: 'cetnova26@gmail.com' },
    query: {},
  }, response)

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body, { pending: 2, approved: 10, rejected: 1, total: 13 })
  assert.equal(requestedBranch, undefined)
})

test('registration stats are scoped to branch admins and filtered by Super Admin', async t => {
  t.after(restoreDb)
  const requestedBranches = []
  db.getStudentRegistrationStats = async branch => {
    requestedBranches.push(branch)
    return { pending: 1, approved: 2, rejected: 0 }
  }
  const branchAdmin = {
    role: 'admin',
    adminRole: 'ADMIN',
    status: 'approved',
    branch: 'Worli',
    email: 'worli-admin@example.test',
  }

  const branchResponse = createResponse()
  await userStatsHandler({ user: branchAdmin, query: {} }, branchResponse)
  assert.equal(branchResponse.statusCode, 200)
  assert.deepEqual(requestedBranches, ['Worli'])

  const deniedResponse = createResponse()
  await userStatsHandler({ user: branchAdmin, query: { branch: 'Byculla' } }, deniedResponse)
  assert.equal(deniedResponse.statusCode, 403)
  assert.deepEqual(requestedBranches, ['Worli'])

  const superAdminResponse = createResponse()
  await userStatsHandler({
    user: { role: 'admin', adminRole: 'Super Admin', email: 'cetnova26@gmail.com' },
    query: { branch: 'Byculla' },
  }, superAdminResponse)
  assert.equal(superAdminResponse.statusCode, 200)
  assert.deepEqual(requestedBranches, ['Worli', 'Byculla'])
})

test('branch administrators cannot read or reveal credentials for students from another branch', async t => {
  t.after(restoreDb)
  const branchAdmin = {
    role: 'admin',
    status: 'approved',
    adminRole: 'ADMIN',
    branch: 'Worli',
    email: 'worli-admin@example.test',
  }
  db.findUserById = async () => ({ ...student, branch: 'Byculla' })

  const reportResponse = createResponse()
  await reportHandler({ user: branchAdmin, params: { id: student.id }, query: {} }, reportResponse)
  assert.equal(reportResponse.statusCode, 403)

  const credentialResponse = createResponse()
  await temporaryPasswordHandler({ user: branchAdmin, params: { id: student.id } }, credentialResponse)
  assert.equal(credentialResponse.statusCode, 403)
})

test('self-service profile updates ignore branch changes', async t => {
  t.after(restoreDb)
  let update
  db.findUserById = async () => ({ ...student, branch: 'Worli' })
  db.updateUser = async (id, values) => {
    update = { id, values }
    return { ...student, branch: 'Worli', ...values }
  }

  const response = createResponse()
  await profileHandler({
    user: { id: student.id },
    body: { name: 'Updated name', branch: 'Byculla' },
  }, response)

  assert.equal(response.statusCode, 200)
  assert.equal(update.values.name, 'Updated name')
  assert.equal(update.values.branch, undefined)
})

test('temporary-password reset requires explicit confirmation', async t => {
  t.after(restoreDb)
  let lookupCalled = false
  db.findUserById = async () => {
    lookupCalled = true
    return null
  }

  const response = createResponse()
  await resetTemporaryPasswordHandler({ user: superAdmin, params: { id: 'student-1' }, body: {} }, response)

  assert.equal(response.statusCode, 400)
  assert.equal(lookupCalled, false)
})

test('admin reset uses the assigned MHT-CET ID as the hashed temporary password', async t => {
  t.after(() => {
    restoreDb()
    restoreEmailNotifications()
  })
  const approvedStudent = {
    id: 'student-1',
    role: 'student',
    status: 'approved',
    mhcetId: 'MHC-2026-00001',
    approvedAt: '2026-10-13T00:00:00.000Z',
  }
  let update
  let notification
  db.findUserById = async () => approvedStudent
  db.updateUser = async (id, values) => {
    update = { id, values }
    return { ...approvedStudent, ...values }
  }
  emailNotifications.createInitialTemporaryPassword = password => ({
    password,
    ciphertext: `encrypted:${password}`,
  })
  emailNotifications.sendInitialTemporaryPassword = async (...args) => {
    notification = args
    return { status: 'accepted' }
  }
  const response = createResponse()

  await resetTemporaryPasswordHandler({
    user: superAdmin,
    params: { id: approvedStudent.id },
    body: { confirm: true },
  }, response)

  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['Cache-Control'], 'no-store')
  assert.equal(update.id, approvedStudent.id)
  assert.equal(await require('bcryptjs').compare(approvedStudent.mhcetId, update.values.password), true)
  assert.equal(update.values.mustResetPassword, true)
  assert.equal(update.values.initialPasswordCiphertext, `encrypted:${approvedStudent.mhcetId}`)
  assert.equal(update.values.mhcetPassword, null)
  assert.equal(response.body.password, approvedStudent.mhcetId)
  assert.equal(response.body.emailStatus, 'accepted')
  assert.equal(notification[1], `encrypted:${approvedStudent.mhcetId}`)
  assert.match(notification[2].idempotencyKey, /^student-welcome-reset:student-1:/)
})

test('student approval uses the newly assigned MHT-CET ID as the temporary password', async t => {
  t.after(() => {
    restoreDb()
    restoreEmailNotifications()
  })
  const pendingStudent = {
    id: 'student-2',
    role: 'student',
    status: 'pending',
    name: 'Aarav',
    email: 'aarav@example.com',
  }
  let update
  let notification
  db.findUserById = async () => pendingStudent
  db.getAllUsers = async () => []
  db.updateUser = async (id, values) => {
    update = { id, values }
    return { ...pendingStudent, ...values }
  }
  emailNotifications.createInitialTemporaryPassword = password => ({
    password,
    ciphertext: `encrypted:${password}`,
  })
  emailNotifications.sendInitialTemporaryPassword = async (...args) => {
    notification = args
    return { status: 'accepted' }
  }
  const response = createResponse()

  await approveStudentHandler({ user: superAdmin, params: { id: pendingStudent.id } }, response)

  assert.equal(response.statusCode, 200)
  assert.match(update.values.mhcetId, /^MHC-\d{4}-\d{5}$/)
  assert.equal(await require('bcryptjs').compare(update.values.mhcetId, update.values.password), true)
  assert.equal(update.values.mustResetPassword, true)
  assert.equal(update.values.initialPasswordCiphertext, `encrypted:${update.values.mhcetId}`)
  assert.equal(response.body.mhcetId, update.values.mhcetId)
  assert.equal(notification[1], `encrypted:${update.values.mhcetId}`)
})

test('student report is scoped to the requested student and retains assigned attempt data', async t => {
  t.after(restoreDb)
  const requestedIds = []
  db.findUserById = async id => id === student.id ? student : null
  db.getTestResultsByUserId = async id => {
    requestedIds.push(id)
    return [result]
  }
  db.getMockTestAssignments = async () => [
    assignment,
    { ...assignment, _id: 'other-assignment', studentIds: ['student-2'] },
    { ...assignment, _id: 'draft-assignment', visibility: 'draft' },
  ]
  db.getMockTestAttempts = async (assignmentId, studentId) => {
    assert.equal(assignmentId, assignment._id)
    assert.equal(studentId, student.id)
    return [attempt]
  }
  db.getQuestions = async () => [{ _id: 'question-1', subject: 'Physics', correctIndex: 0 }]

  const response = createResponse()
  await reportHandler({ user: superAdmin, params: { id: student.id }, query: {} }, response)

  assert.equal(response.statusCode, 200)
  assert.deepEqual(requestedIds, [student.id])
  assert.deepEqual(response.body.assignments.map(item => item.id), [assignment._id])
  assert.equal(response.body.results[0].id, result._id)
  assert.equal(response.body.results[0].subjectQuestionStats.Physics.correct, 1)
  assert.equal(response.body.attempts[0].resultId, result._id)
  assert.equal(response.body.student.password, undefined)
  assert.equal(response.body.student.mhcetPassword, undefined)
})

test('student report rejects impossible dates before reading student data', async t => {
  t.after(restoreDb)
  let lookupCalled = false
  db.findUserById = async () => {
    lookupCalled = true
    return student
  }

  const response = createResponse()
  await reportHandler({ user: superAdmin, params: { id: student.id }, query: { from: '2026-02-30' } }, response)

  assert.equal(response.statusCode, 400)
  assert.equal(lookupCalled, false)
})

test('student report returns not found for non-students or missing IDs', async t => {
  t.after(restoreDb)
  db.findUserById = async () => ({ id: 'admin-1', role: 'admin' })

  const response = createResponse()
  await reportHandler({ user: superAdmin, params: { id: 'admin-1' }, query: {} }, response)

  assert.equal(response.statusCode, 404)
  assert.match(response.body.message, /Student not found/)
})

test('student deletion permanently removes the account and reports email reuse', async t => {
  t.after(restoreDb)
  let deletedId
  db.findUserById = async () => student
  db.deleteStudentAccount = async id => {
    deletedId = id
    return true
  }

  const response = createResponse()
  await deleteStudentHandler({ params: { id: student.id } }, response)

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body, {
    success: true,
    deleted: true,
    message: 'Student account and associated data were permanently deleted. The email can now be reused.',
  })
  assert.equal(deletedId, student.id)
})

test('student deletion cannot be used to delete non-student accounts', async t => {
  t.after(restoreDb)
  db.findUserById = async () => ({ ...student, role: 'admin' })
  let deleteCalled = false
  db.deleteStudentAccount = async () => {
    deleteCalled = true
    return true
  }

  const response = createResponse()
  await deleteStudentHandler({ params: { id: student.id } }, response)

  assert.equal(response.statusCode, 400)
  assert.equal(deleteCalled, false)
})

test('rejection does not delete an applicant if its email cannot be queued', async t => {
  t.after(() => {
    restoreDb()
    restoreEmailNotifications()
  })
  let deleteCalled = false
  db.findUserById = async () => ({ ...student, email: 'applicant@example.test' })
  db.deleteUser = async () => { deleteCalled = true }
  emailNotifications.sendRejectionEmail = async () => { throw new Error('outbox unavailable') }

  const response = createResponse()
  await rejectStudentHandler({ user: superAdmin, params: { id: student.id }, body: {} }, response)

  assert.equal(response.statusCode, 500)
  assert.equal(deleteCalled, false)
})

test('admin authorization rejects students from the report route', () => {
  const response = createResponse()
  let passed = false
  adminOnly({ user: { role: 'student' } }, response, () => {
    passed = true
  })

  assert.equal(response.statusCode, 403)
  assert.equal(passed, false)
})

test('test review returns authorized questions in saved attempt order', async t => {
  t.after(restoreDb)
  db.getTestResultById = async () => ({
    _id: 'result-1',
    userId: 'student-1',
    questionIds: ['question-2', 'question-1'],
    answers: { 'question-2': 1 },
  })
  db.getMockTestAssignments = async () => []
  db.getQuestions = async () => [
    { _id: 'question-1', correctIndex: 0 },
    { _id: 'question-2', correctIndex: 1 },
  ]

  const response = createResponse()
  await reviewHandler({ params: { id: 'result-1' }, user: { id: 'student-1', role: 'student' } }, response)

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.questions.map(question => question._id), ['question-2', 'question-1'])
})

test('test review denies access to another student before loading answers', async t => {
  t.after(restoreDb)
  db.getTestResultById = async () => ({
    _id: 'result-1',
    userId: 'student-1',
    questionIds: ['question-1'],
    answers: {},
  })
  let questionsRequested = false
  db.getQuestions = async () => {
    questionsRequested = true
    return []
  }

  const response = createResponse()
  await reviewHandler({ params: { id: 'result-1' }, user: { id: 'student-2', role: 'student' } }, response)

  assert.equal(response.statusCode, 403)
  assert.equal(questionsRequested, false)
})

test('student history view requests compact, owner-scoped pages and reports whether more data exists', async t => {
  t.after(restoreDb)
  let query
  db.getTestResultsByUserId = async (userId, options) => {
    query = { userId, ...options }
    return [{ _id: 'result-2', userId, testName: 'Practice · Physics', score: 8 }]
  }
  db.getMockTestAssignments = async () => []

  const response = createResponse()
  await myResultsHandler({
    query: { view: 'history', page: '2', limit: '1' },
    user: { id: 'student-2', role: 'student' },
  }, response)

  assert.deepEqual(query, { userId: 'student-2', page: 2, limit: 1, summaryOnly: true })
  assert.deepEqual(response.body, {
    results: [{ _id: 'result-2', userId: 'student-2', testName: 'Practice · Physics', score: 8 }],
    hasMore: true,
  })
})

test('legacy student results endpoint keeps its array response contract', async t => {
  t.after(restoreDb)
  db.getTestResultsByUserId = async () => [{ _id: 'result-1', testName: 'Saved test' }]
  db.getMockTestAssignments = async () => []

  const response = createResponse()
  await myResultsHandler({ query: {}, user: { id: 'student-1', role: 'student' } }, response)

  assert.deepEqual(response.body, [{ _id: 'result-1', testName: 'Saved test' }])
})
