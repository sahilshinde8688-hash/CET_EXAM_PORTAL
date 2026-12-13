// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  document.cookie = 'csrfToken=; Max-Age=0; path=/'
})

describe('authenticator settings API', () => {
  it('sends CSRF tokens with authenticator setup and disable requests', async () => {
    const csrfToken = `${Date.now()}.test-token`
    document.cookie = `csrfToken=${csrfToken}; path=/`

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        challengeToken: 'c'.repeat(43),
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        setupRequired: true,
        qrCodeDataUrl: 'data:image/png;base64,test',
        manualSecret: 'TESTSECRET',
        backupCodes: [],
        success: true,
      }),
    }) as Response)
    vi.stubGlobal('fetch', fetchMock)

    const { authAPI } = await import('./api')
    const setup = await authAPI.startAuthenticatorSetup('current-password')
    await authAPI.verifyAuthenticatorSetup(setup.challengeToken, '123456')
    await authAPI.cancelAuthenticatorSetup(setup.challengeToken)
    await authAPI.disableAuthenticator('current-password', '123456')

    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get('X-CSRF-Token')))
      .toEqual([csrfToken, csrfToken, csrfToken, csrfToken])
  })
})
