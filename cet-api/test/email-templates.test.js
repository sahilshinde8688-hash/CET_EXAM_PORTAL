const test = require('node:test')
const assert = require('node:assert/strict')
const {
  resultEmail,
  assignmentCompletionEmail,
  parentResultEmail,
  welcomeEmail,
  passwordChangedEmail,
  applicationRejectionEmail,
  adminTestEmail,
} = require('../services/emailTemplates')

test('result template escapes untrusted labels and reports saved score metrics', () => {
  const email = resultEmail({
    studentName: '<img src=x onerror=alert(1)>',
    testName: 'Mock <script>alert(1)</script>',
    result: {
      score: 14,
      totalMarks: 20,
      percentile: 70,
      correct: 7,
      incorrect: 2,
      unanswered: 1,
      duration: 90,
      attemptedAt: '2026-10-11T09:00:00.000Z',
      answers: { confidential: 'must not appear in email' },
    },
    reportUrl: 'https://example.test/results',
  })

  assert.match(email.htmlContent, /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.doesNotMatch(email.htmlContent, /<script>|<img src=x/)
  assert.match(email.htmlContent, /70\.0%/)
  assert.match(email.textContent, /Accuracy: 77\.8%/)
  assert.doesNotMatch(email.htmlContent, /must not appear in email/)
  assert.match(email.htmlContent, /https:\/\/example\.test\/results/)
})

test('assignment completion email distinguishes a personal result from a no-attempt booklet', () => {
  const submitted = assignmentCompletionEmail({
    studentName: '<Student>',
    testName: 'CET practice',
    result: { score: 8, totalMarks: 10, correct: 4, incorrect: 1, unanswered: 0 },
    reportUrl: 'https://example.test/results',
  })
  const absent = assignmentCompletionEmail({
    studentName: 'Student',
    testName: 'CET practice',
    result: null,
    reportUrl: 'https://example.test/results',
  })

  assert.match(submitted.htmlContent, /&lt;Student&gt;/)
  assert.match(submitted.htmlContent, /8 \/ 10/)
  assert.match(submitted.textContent, /full solutions booklet are attached as a PDF/)
  assert.match(absent.textContent, /No attempt was recorded for you/)
  assert.doesNotMatch(absent.textContent, /Score:/)
})

test('parent, welcome, and password notifications include secure setup and report links only', () => {
  const parent = parentResultEmail({
    studentName: 'Aarav',
    testName: 'CET Practice',
    result: { score: 8, totalMarks: 10, percentile: 80 },
    reportUrl: 'https://api.example.test/api/email/parent-report/secure-token',
  })

  test('initial welcome email keeps the temporary password active until the user changes it', () => {
    const welcome = welcomeEmail({
      studentName: 'Aarav',
      username: 'MHC-2026-00001',
      loginUrl: 'https://cetnova.example.test/login',
      temporaryPassword: 'safe-temp-password-123',
    })

    assert.match(welcome.htmlContent, /cid:welcome-animation/)
    assert.match(welcome.htmlContent, /safe-temp-password-123/)
    assert.match(welcome.htmlContent, /STUDENT ID/)
    assert.match(welcome.htmlContent, /TEMPORARY PASSWORD/)
    assert.match(welcome.htmlContent, /Activate my ID card/)
    assert.match(welcome.htmlContent, /<body style="margin:0;background:#f4633a/)
    assert.match(welcome.htmlContent, /cellpadding="0" style="background:#f4633a;padding:24px 12px 34px"/)
    assert.match(welcome.textContent, /Temporary password: safe-temp-password-123/)
    assert.match(welcome.textContent, /temporary password remains active until you change it/i)
    assert.doesNotMatch(welcome.htmlContent, /setup_token/)
  })
  const welcome = welcomeEmail({
    studentName: 'Aarav',
    username: 'MHC-2026-00001',
    loginUrl: 'https://cetnova.example.test/login',
    setupUrl: 'https://cetnova.example.test/login?setup_token=one-time-token',
  })
  const password = passwordChangedEmail({ studentName: 'Aarav', loginUrl: 'https://cetnova.example.test/login' })

  assert.match(parent.htmlContent, /secure-token/)
  assert.match(parent.textContent, /80\.0%/)
  assert.match(welcome.htmlContent, /MHC-2026-00001/)
  assert.match(welcome.htmlContent, /cid:welcome-animation/)
  assert.match(welcome.htmlContent, /alt="Welcome to CETNova"/)
  assert.match(welcome.htmlContent, /STUDENT ID/)
  assert.match(welcome.htmlContent, /<body style="margin:0;background:#f4633a/)
  assert.match(welcome.htmlContent, /PASSWORD SETUP/)
  assert.match(welcome.htmlContent, /Set up my password/)
  assert.match(welcome.htmlContent, /setup_token=one-time-token/)
  assert.match(welcome.textContent, /one-time-token/)
  assert.doesNotMatch(welcome.htmlContent, /password is .* /i)
  assert.match(password.textContent, /password .* was changed/i)
  assert.doesNotMatch(password.textContent, /new password/i)
})

test('security and rejection templates share CETNova branding and escape dynamic content', () => {
  const previousFrontendUrl = process.env.FRONTEND_URL
  process.env.FRONTEND_URL = 'https://cetnova.example.test'
  try {
    const rejection = applicationRejectionEmail({
      studentName: '<Student>',
      reason: '<script>unsafe</script>',
      loginUrl: 'https://cetnova.example.test/login',
    })
    const adminTest = adminTestEmail({
      adminName: '<Admin>',
      loginUrl: 'https://cetnova.example.test/login',
    })

    for (const email of [rejection, adminTest]) {
      assert.match(email.htmlContent, /alt="CETNova"/)
      assert.match(email.htmlContent, /https:\/\/cetnova\.example\.test\/logo\.png/)
      assert.match(email.textContent, /CETNova/)
    }
    assert.match(rejection.htmlContent, /&lt;script&gt;unsafe&lt;\/script&gt;/)
    assert.doesNotMatch(rejection.htmlContent, /<script>/)
    assert.match(adminTest.htmlContent, /&lt;Admin&gt;/)
  } finally {
    if (previousFrontendUrl === undefined) delete process.env.FRONTEND_URL
    else process.env.FRONTEND_URL = previousFrontendUrl
  }
})
