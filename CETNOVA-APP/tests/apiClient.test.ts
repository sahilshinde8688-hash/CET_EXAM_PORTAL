// Runtime validation coverage for: native API login and MFA request contracts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiOrigin = 'https://cet-exam-portal-1.onrender.com';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function freshCsrfToken(): string {
  return `${Date.now()}.test-signature`;
}

describe('native authentication API contract', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('EXPO_PUBLIC_API_URL', apiOrigin);
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('requests a backend MFA challenge using the configured API origin', async () => {
    const { login } = await import('../services/apiClient');
    const challenge = {
      requiresMfa: true,
      challengeToken: 'challenge-token',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      setupRequired: false,
    };
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ csrfToken: freshCsrfToken() }))
      .mockResolvedValueOnce(jsonResponse(challenge));

    await expect(login('student@example.com', 'test-password', true)).resolves.toEqual(challenge);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${apiOrigin}/api/auth/csrf`);
    const [url, options] = fetchMock.mock.calls[1] ?? [];
    expect(url).toBe(`${apiOrigin}/api/auth/login`);
    expect(options?.method).toBe('POST');
    expect(options?.credentials).toBe('omit');
    expect(new Headers(options?.headers).get('X-CSRF-Token')).toBeTruthy();
    expect(JSON.parse(String(options?.body))).toEqual({
      email: 'student@example.com',
      password: 'test-password',
      rememberMe: true,
      nativeSession: true,
    });
  });

  it('sends the verification code to the backend and accepts a complete native session only', async () => {
    const { verifyMfa } = await import('../services/apiClient');
    const session = {
      id: 'student-id',
      name: 'CET Student',
      email: 'student@example.com',
      role: 'student',
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      sessionId: 'session-id',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      inactivityTimeoutSeconds: 1800,
    };
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ csrfToken: freshCsrfToken() }))
      .mockResolvedValueOnce(jsonResponse(session));

    await expect(verifyMfa('challenge-token', '123456')).resolves.toMatchObject(session);

    const [url, options] = fetchMock.mock.calls[1] ?? [];
    expect(url).toBe(`${apiOrigin}/api/auth/mfa/verify`);
    expect(JSON.parse(String(options?.body))).toEqual({
      challengeToken: 'challenge-token',
      code: '123456',
      nativeSession: true,
    });
  });

  it('rejects an incomplete MFA response instead of returning a partial session', async () => {
    const { verifyMfa } = await import('../services/apiClient');
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ csrfToken: freshCsrfToken() }))
      .mockResolvedValueOnce(jsonResponse({
        id: 'student-id',
        name: 'CET Student',
        email: 'student@example.com',
      }));

    await expect(verifyMfa('challenge-token', '123456'))
      .rejects.toThrow('MFA succeeded, but the API did not return a complete native session.');
  });
});
