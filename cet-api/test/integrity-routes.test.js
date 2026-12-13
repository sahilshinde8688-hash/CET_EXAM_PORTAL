const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const Module = require('node:module')
const express = require('express')

const calls = []
const submissions = new Map([
  ['submission-1', { id: 'submission-1', ownerId: 'student-1' }],
])
const integrityService = new Proxy({}, {
  get(_target, method) {
    return async (user, id, body) => {
      calls.push({ method, userId: user.id, role: user.role, id, body })
      if (method === 'getSubmission') {
        const submission = submissions.get(id)
        if (!submission || (user.role === 'student' && submission.ownerId !== user.id)) {
          throw Object.assign(new Error('The requested submission is not available.'), { status: 404 })
        }
        return { submission: { id: submission.id } }
      }
      return { accepted: true }
    }
  },
})
const pass = (req, res, next) => next()
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === '../services/integrityService') return integrityService
  if (request === '../services/pdfText') {
    return { extractPdfPages: async () => ({ pages: [], hasText: false, truncated: false }), PdfTextError: class PdfTextError extends Error {} }
  }
  if (request === '../middleware/auth') {
    return {
      protect: (req, res, next) => {
        if (req.headers.authorization !== 'Bearer test-session') {
          return res.status(401).json({ success: false, message: 'Authentication required.' })
        }
        req.user = {
          id: req.headers['x-user-id'] || 'student-1',
          role: req.headers['x-user-role'] || 'student',
        }
        return next()
      },
    }
  }
  if (request === '../middleware/rateLimit') return { apiLimiter: pass, uploadLimiter: pass }
  if (request === '../middleware/csrf') return { validateCsrfToken: pass }
  return originalLoad.call(this, request, parent, isMain)
}

let integrityRouter
try {
  integrityRouter = require('../routes/integrityRoutes')
} finally {
  Module._load = originalLoad
}

const request = (port, { method = 'GET', path = '/', role = 'student', userId = 'student-1', body, authenticated = true } = {}) => new Promise((resolve, reject) => {
  const payload = body === undefined ? '' : JSON.stringify(body)
  const req = http.request({
    hostname: '127.0.0.1',
    port,
    path,
    method,
    headers: {
      ...(authenticated ? { Authorization: 'Bearer test-session' } : {}),
      'X-User-Role': role,
      'X-User-Id': userId,
      ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
    },
  }, res => {
    let responseBody = ''
    res.setEncoding('utf8')
    res.on('data', chunk => { responseBody += chunk })
    res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(responseBody) }))
  })
  req.on('error', reject)
  req.end(payload)
})

const uploadRequest = (port, { filename, contentType, contents }) => new Promise((resolve, reject) => {
  const boundary = '----integrity-test-boundary'
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`),
    contents,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const req = http.request({
    hostname: '127.0.0.1',
    port,
    path: '/assignments/123e4567-e89b-42d3-a456-426614174000/submissions',
    method: 'POST',
    headers: {
      Authorization: 'Bearer test-session',
      'X-User-Role': 'student',
      'X-User-Id': 'student-1',
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': payload.length,
    },
  }, res => {
    let responseBody = ''
    res.setEncoding('utf8')
    res.on('data', chunk => { responseBody += chunk })
    res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(responseBody) }))
  })
  req.on('error', reject)
  req.end(payload)
})

const withServer = async callback => {
  const app = express()
  app.use(express.json())
  app.use(integrityRouter)
  const server = http.createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    await callback(server.address().port)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('integrity endpoints require an authenticated portal session', async () => {
  await withServer(async port => {
    const response = await request(port, { path: '/assignments', authenticated: false })
    assert.equal(response.status, 401)
  })
})

test('students cannot create teacher assignments', async () => {
  calls.length = 0
  await withServer(async port => {
    const response = await request(port, {
      method: 'POST',
      path: '/assignments',
      role: 'student',
      body: { title: 'Assignment' },
    })
    assert.equal(response.status, 403)
    assert.equal(calls.length, 0)
  })
})

test('students cannot retrieve another student submission by changing its ID', async () => {
  calls.length = 0
  await withServer(async port => {
    const response = await request(port, {
      path: '/submissions/submission-1',
      role: 'student',
      userId: 'student-2',
    })
    assert.equal(response.status, 404)
    assert.equal(JSON.stringify(response.body).includes('submission-1'), false)
  })
})

test('a student can retrieve their own submission report', async () => {
  calls.length = 0
  await withServer(async port => {
    const response = await request(port, { path: '/submissions/submission-1' })
    assert.equal(response.status, 200)
    assert.deepEqual(response.body.data.submission, { id: 'submission-1' })
    assert.equal(calls[0].method, 'getSubmission')
  })
})

test('submission upload rejects a spoofed PDF signature before analysis', async () => {
  calls.length = 0
  await withServer(async port => {
    const response = await uploadRequest(port, {
      filename: 'answer.pdf',
      contentType: 'application/pdf',
      contents: Buffer.from('not a PDF file'),
    })
    assert.equal(response.status, 400)
    assert.match(response.body.message, /valid PDF signature/i)
    assert.equal(calls.some(call => call.method === 'createSubmission'), false)
  })
})

test('submission upload rejects file extensions and MIME types that do not match', async () => {
  calls.length = 0
  await withServer(async port => {
    const response = await uploadRequest(port, {
      filename: 'answer.pdf',
      contentType: 'text/plain',
      contents: Buffer.from('plain text'),
    })
    assert.equal(response.status, 400)
    assert.match(response.body.message, /matching MIME types/i)
    assert.equal(calls.some(call => call.method === 'createSubmission'), false)
  })
})
