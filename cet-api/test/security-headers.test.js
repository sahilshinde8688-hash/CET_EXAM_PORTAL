const assert = require('node:assert/strict')
const test = require('node:test')
const { applySecurityHeaders, configureCors } = require('../middleware/securityHeaders')

const deployedFrontendOrigin = 'https://cetnova.vercel.app'

test('production CORS allows the deployed frontend but rejects other Vercel origins', (t) => {
  const previousEnvironment = {
    NODE_ENV: process.env.NODE_ENV,
    FRONTEND_URL: process.env.FRONTEND_URL,
    CLIENT_URL: process.env.CLIENT_URL,
    CORS_ORIGINS: process.env.CORS_ORIGINS,
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  test('CSP does not permit unsafe-inline scripts', () => {
    const headers = {}
    const response = {
      setHeader(name, value) {
        headers[name] = value
      },
      removeHeader(name) {
        delete headers[name]
      },
    }
    applySecurityHeaders()({}, response, () => {})
    assert.doesNotMatch(headers['Content-Security-Policy'], /script-src[^;]*'unsafe-inline'/)
  })

  process.env.NODE_ENV = 'production'
  delete process.env.FRONTEND_URL
  delete process.env.CLIENT_URL
  delete process.env.CORS_ORIGINS

  const { origin } = configureCors()
  origin(deployedFrontendOrigin, (error, allowed) => {
    assert.ifError(error)
    assert.equal(allowed, true)
  })
  origin('https://unrelated-project.vercel.app', (error, allowed) => {
    assert.match(error.message, /not permitted/)
    assert.equal(allowed, false)
  })
})
