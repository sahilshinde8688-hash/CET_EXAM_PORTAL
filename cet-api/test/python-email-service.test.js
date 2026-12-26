const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

const originalLoad = Module._load
const originalEnvironment = {
  PYTHON_EMAIL_SERVICE_URL: process.env.PYTHON_EMAIL_SERVICE_URL,
  PYTHON_EMAIL_SERVICE_TOKEN: process.env.PYTHON_EMAIL_SERVICE_TOKEN,
  EMAIL_SENDER_EMAIL: process.env.EMAIL_SENDER_EMAIL,
  EMAIL_SENDER_NAME: process.env.EMAIL_SENDER_NAME,
  EMAIL_FROM: process.env.EMAIL_FROM,
  EMAIL_FROM_NAME: process.env.EMAIL_FROM_NAME,
}
const requests = []
let getImplementation = async url => ({
  data: url.endsWith('/health') ? { status: 'ok' } : { configured: true, missing: [] },
})
let postImplementation = async () => ({ data: { messageId: '<message-1>' } })

Module._load = function (request, parent, isMain) {
  if (request === 'axios') {
    return {
      get: (...args) => {
        requests.push(args)
        return getImplementation(...args)
      },
      post: (...args) => {
        requests.push(args)
        return postImplementation(...args)
      },
    }
  }
  return originalLoad.call(this, request, parent, isMain)
}

let emailService
try {
  emailService = require('../services/pythonEmailService')
} finally {
  Module._load = originalLoad
}

const configure = () => {
  process.env.PYTHON_EMAIL_SERVICE_URL = 'https://mailer.example.test/'
  process.env.PYTHON_EMAIL_SERVICE_TOKEN = 'test-only-service-token'
  process.env.EMAIL_SENDER_EMAIL = 'sender@example.test'
  process.env.EMAIL_SENDER_NAME = 'CETNova'
  delete process.env.EMAIL_FROM
  delete process.env.EMAIL_FROM_NAME
}

const restoreEnvironment = () => {
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  requests.length = 0
  getImplementation = async url => ({
    data: url.endsWith('/health') ? { status: 'ok' } : { configured: true, missing: [] },
  })
  postImplementation = async () => ({ data: { messageId: '<message-1>' } })
}

test('sends messages to the authenticated Python mailer service', async t => {
  t.after(restoreEnvironment)
  configure()

  const result = await emailService.sendEmail({
    to: [{ email: 'student@example.test', name: 'Student' }],
    subject: 'Result',
    htmlContent: '<p>Result</p>',
    textContent: 'Result',
  })

  assert.deepEqual(result, { messageId: '<message-1>' })
  assert.equal(requests.length, 1)
  assert.equal(requests[0][0], 'https://mailer.example.test/send')
  assert.deepEqual(requests[0][1].to, [{ email: 'student@example.test', name: 'Student' }])
  assert.equal(requests[0][2].headers.Authorization, 'Bearer test-only-service-token')
  assert.equal(requests[0][2].timeout, 45_000)
})

test('forwards inline GIF attachments to the Python mailer', async t => {
  t.after(restoreEnvironment)
  configure()

  await emailService.sendEmail({
    to: [{ email: 'student@example.test' }],
    subject: 'Welcome',
    htmlContent: '<img src="cid:welcome-animation">',
    textContent: 'Welcome',
    attachments: [{
      filename: 'welcome-animation.gif',
      contentType: 'image/gif',
      contentId: 'welcome-animation',
      data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
    }],
  })

  assert.deepEqual(requests[0][1].attachments, [{
    filename: 'welcome-animation.gif',
    contentType: 'image/gif',
    contentId: 'welcome-animation',
    data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
  }])
})

test('accepts EMAIL_FROM aliases used by Brevo SMTP configuration', async t => {
  t.after(restoreEnvironment)
  delete process.env.EMAIL_SENDER_EMAIL
  delete process.env.EMAIL_SENDER_NAME
  process.env.EMAIL_FROM = 'sender@example.test'
  process.env.EMAIL_FROM_NAME = 'CETNova Security'
  process.env.PYTHON_EMAIL_SERVICE_URL = 'https://mailer.example.test'
  process.env.PYTHON_EMAIL_SERVICE_TOKEN = 'test-only-service-token'

  assert.deepEqual(emailService.getConfiguration(), {
    senderEmail: 'sender@example.test',
    senderName: 'CETNova Security',
    serviceUrlConfigured: true,
    serviceTokenConfigured: true,
  })
  assert.equal((await emailService.validateEmailService()).valid, true)
})

test('reports missing service configuration without making a request', async t => {
  t.after(restoreEnvironment)
  delete process.env.PYTHON_EMAIL_SERVICE_URL

  await assert.rejects(
    emailService.sendEmail({ to: [{ email: 'student@example.test' }], subject: 'Result' }),
    error => error instanceof emailService.EmailDeliveryError
      && /PYTHON_EMAIL_SERVICE_URL/.test(error.message),
  )
  assert.equal(requests.length, 0)
})

test('checks that the Python mailer and its SMTP configuration are ready', async t => {
  t.after(restoreEnvironment)
  configure()

  assert.equal((await emailService.validateEmailService()).valid, true)
  assert.equal(requests[0][0], 'https://mailer.example.test/health')
  assert.equal(requests[1][0], 'https://mailer.example.test/ready')
  assert.equal(requests[0][1].headers.Authorization, 'Bearer test-only-service-token')
})

test('readiness reports missing mailer variable names without exposing values', async t => {
  t.after(restoreEnvironment)
  configure()
  getImplementation = async url => {
    if (url.endsWith('/health')) return { data: { status: 'ok' } }
    throw {
      response: {
        status: 503,
        data: { status: 'not_configured', configured: false, missing: ['EMAIL_SMTP_PASSWORD'] },
      },
    }
  }

  await assert.rejects(
    emailService.validateEmailService(),
    error => error.statusCode === 503
      && /EMAIL_SMTP_PASSWORD/.test(error.message)
      && !/test-only-service-token/.test(error.message),
  )
})

test('service authentication mismatch is actionable and DNS failures are classified', async t => {
  t.after(restoreEnvironment)
  configure()
  getImplementation = async url => {
    if (url.endsWith('/health')) return { data: { status: 'ok' } }
    throw { response: { status: 401, data: { error: 'Unauthorized.' } } }
  }
  await assert.rejects(
    emailService.validateEmailService(),
    error => error.statusCode === 401 && /service token/i.test(error.message),
  )

  getImplementation = async () => { throw Object.assign(new Error('lookup failed'), { code: 'ENOTFOUND' }) }
  await assert.rejects(
    emailService.validateEmailService(),
    error => error.category === 'mailer_dns' && /PYTHON_EMAIL_SERVICE_URL/.test(error.message),
  )
})

test('classifies transient service errors and uncertain transport failures', async t => {
  t.after(restoreEnvironment)
  configure()
  postImplementation = async () => {
    throw { response: { status: 503, data: { error: 'SMTP temporarily unavailable.', retryable: true } } }
  }
  await assert.rejects(
    emailService.sendEmail({ to: [{ email: 'student@example.test' }], subject: 'Result' }),
    error => error.retryable === true && error.statusCode === 503,
  )

  postImplementation = async () => { throw new Error('network disconnected') }
  await assert.rejects(
    emailService.sendEmail({ to: [{ email: 'student@example.test' }], subject: 'Result' }),
    error => error.uncertain === true && !error.retryable
      && !/network disconnected/.test(error.message),
  )
})

test('classifies a refused mailer connection as a definite retryable failure', async t => {
  t.after(restoreEnvironment)
  configure()
  postImplementation = async () => { throw Object.assign(new Error('connect failed'), { code: 'ECONNREFUSED' }) }

  await assert.rejects(
    emailService.sendEmail({ to: [{ email: 'student@example.test' }], subject: 'Result' }),
    error => error.retryable === true
      && !error.uncertain
      && /ECONNREFUSED/.test(error.message),
  )
})

test('does not expose SMTP credentials returned by a mailer error', async t => {
  t.after(restoreEnvironment)
  configure()
  postImplementation = async () => {
    throw { response: { status: 502, data: { error: 'SMTP authentication failed.' } } }
  }

  await assert.rejects(
    emailService.sendEmail({ to: [{ email: 'student@example.test' }], subject: 'Welcome' }),
    error => error.statusCode === 502
      && /authentication failed/i.test(error.message)
      && !error.message.includes('test-only-service-token'),
  )
})
