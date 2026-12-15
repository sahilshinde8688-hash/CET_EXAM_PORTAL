const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

let createCalls = 0
const db = {
  createMockTest: async mockTest => {
    createCalls += 1
    return { ...mockTest, _id: 'mock-test-1' }
  },
}
const next = (req, res, callback) => callback()
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === '../services/dbService') return db
  if (request === '../middleware/auth') return { protect: next, adminOnly: next }
  if (request === '../middleware/rateLimit') return { apiLimiter: next }
  if (request === '../middleware/csrf') return { validateCsrfToken: next }
  return originalLoad.call(this, request, parent, isMain)
}

let createHandler
try {
  const { stack } = require('../routes/mockTestRoutes')
  createHandler = stack
    .find(layer => layer.route?.path === '/' && layer.route.methods.post)
    .route.stack.at(-1).handle
} finally {
  Module._load = originalLoad
}

const invokeCreate = async body => {
  const response = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code
      return this
    },
    json(value) {
      this.body = value
      return this
    },
  }
  await createHandler({ body, user: { name: 'Admin' } }, response)
  return response
}

const validPayload = () => ({
  title: 'Limit check',
  subject: 'Physics',
  questions: 200,
  duration: 120,
  maxAttempts: 1,
  difficulty: 'Easy',
  status: 'draft',
  questionIds: Array.from({ length: 200 }, (_, index) => `question-${index}`),
})

test('allows an admin to create a test with exactly 200 questions', async () => {
  createCalls = 0
  const response = await invokeCreate(validPayload())

  assert.equal(response.statusCode, 201)
  assert.equal(createCalls, 1)
})

test('rejects tests over 200 questions before saving', async () => {
  createCalls = 0
  const response = await invokeCreate({ ...validPayload(), questions: 201 })

  assert.equal(response.statusCode, 400)
  assert.match(response.body.message, /no more than 200/)
  assert.equal(createCalls, 0)
})

test('rejects oversized section configuration even if the top-level count is smaller', async () => {
  createCalls = 0
  const questionIds = Array.from({ length: 201 }, (_, index) => `question-${index}`)
  const response = await invokeCreate({
    ...validPayload(),
    questions: 1,
    questionIds: ['question-1'],
    config: { sections: [{ questionIds }] },
  })

  assert.equal(response.statusCode, 400)
  assert.equal(createCalls, 0)
})
