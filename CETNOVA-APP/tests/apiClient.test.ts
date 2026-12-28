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

  it('accepts a complete password-only student session and attaches device metadata', async () => {
    const { login } = await import('../services/apiClient');
    const deviceContext = {
      deviceId: 'device-id',
      deviceName: 'CETNova on Android',
      platform: 'android' as const,
    };
    const session = {
      id: 'student-id',
      name: 'CET Student',
      email: 'student@example.com',
      role: 'student',
      sessionId: 'session-id',
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      persistentLogin: true,
    };
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ csrfToken: freshCsrfToken() }))
      .mockResolvedValueOnce(jsonResponse(session));

    await expect(login('student@example.com', 'test-password', true, true, deviceContext))
      .resolves.toMatchObject(session);
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      nativeSession: true,
      deviceId: 'device-id',
      deviceName: 'CETNova on Android',
      platform: 'android',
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

  it('uses browser cookies and the local API for Expo web login, MFA, and session restore', async () => {
    vi.stubGlobal('window', { location: { hostname: 'localhost' } });
    vi.stubGlobal('document', {});
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ csrfToken: freshCsrfToken() }))
      .mockResolvedValueOnce(jsonResponse({
        requiresMfa: true,
        challengeToken: 'browser-challenge',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        setupRequired: false,
      }))
      .mockResolvedValueOnce(jsonResponse({
        id: 'student-id',
        name: 'CET Student',
        email: 'student@example.com',
        role: 'student',
        sessionId: 'session-id',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        inactivityTimeoutSeconds: 1800,
      }))
      .mockResolvedValueOnce(jsonResponse({
        authenticated: true,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        inactivityTimeoutSeconds: 1800,
        user: {
          id: 'student-id',
          name: 'CET Student',
          email: 'student@example.com',
          role: 'student',
        },
      }));

    const { getCurrentSession, login, verifyMfa } = await import('../services/apiClient');
    await login('student@example.com', 'test-password', true);
    await verifyMfa('browser-challenge', '123456');
    await getCurrentSession();

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://localhost:5000/api/auth/csrf');
    expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe('include');
    const [loginUrl, loginOptions] = fetchMock.mock.calls[1] ?? [];
    expect(loginUrl).toBe('http://localhost:5000/api/auth/login');
    expect(loginOptions?.credentials).toBe('include');
    expect(JSON.parse(String(loginOptions?.body))).toEqual({
      email: 'student@example.com',
      password: 'test-password',
      rememberMe: true,
    });

    const [mfaUrl, mfaOptions] = fetchMock.mock.calls[2] ?? [];
    expect(mfaUrl).toBe('http://localhost:5000/api/auth/mfa/verify');
    expect(mfaOptions?.credentials).toBe('include');
    expect(JSON.parse(String(mfaOptions?.body))).toEqual({
      challengeToken: 'browser-challenge',
      code: '123456',
    });
    const [sessionUrl, sessionOptions] = fetchMock.mock.calls[3] ?? [];
    expect(sessionUrl).toBe('http://localhost:5000/api/auth/session');
    expect(sessionOptions?.credentials).toBe('include');
    expect(new Headers(sessionOptions?.headers).get('Authorization')).toBeNull();
  });

  it('loads booklet answer keys only through the owner-checked review endpoint', async () => {
    const { getStudentExamReview } = await import('../services/apiClient');
    fetchMock.mockResolvedValueOnce(jsonResponse({
      result: {
        _id: 'result-id',
        testName: 'Full Mock',
        subject: 'Mock Test',
        score: 8,
        totalMarks: 10,
        percentile: 84.5,
        duration: 900,
        attemptedAt: '2026-12-25T10:00:00.000Z',
        correct: 1,
        incorrect: 0,
        unanswered: 0,
        totalQuestions: 1,
        questionIds: ['question-1'],
        answers: { 'question-1': 0 },
      },
      questions: [{
        _id: 'question-1',
        text: 'Evaluate $2 + 2$.',
        options: ['4', '5'],
        correctIndex: 0,
        solution: 'Add the two numbers.',
      }],
    }));

    await expect(getStudentExamReview('result-id', 'access-token')).resolves.toMatchObject({
      result: { _id: 'result-id', answers: { 'question-1': 0 } },
      questions: [{ _id: 'question-1', correctIndex: 0 }],
    });

    const [url, options] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(`${apiOrigin}/api/tests/result-id/review`);
    expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer access-token');
    expect(options?.credentials).toBe('omit');
  });

  it('reports a copy attempt as an alert without a violation number', async () => {
    const { reportAssignedExamIntegrityEvent } = await import('../services/apiClient');
    const eventResponse = {
      success: true,
      event: {
        id: 'event-id',
        reason: 'copy_detected',
        violationNumber: null,
        outsideSeconds: 0,
        examStatus: 'in_progress',
        autoSubmitted: false,
        occurredAt: new Date().toISOString(),
      },
      violationCount: 0,
      maxViolations: 3,
      autoSubmitted: false,
      outsideExamSeconds: 0,
    };
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ csrfToken: freshCsrfToken() }))
      .mockResolvedValueOnce(jsonResponse(eventResponse));

    await expect(reportAssignedExamIntegrityEvent(
      'attempt-id',
      'event-uuid',
      'copy_detected',
      {},
      new Date().toISOString(),
      'access-token',
    )).resolves.toMatchObject(eventResponse);

    const [url, options] = fetchMock.mock.calls[1] ?? [];
    expect(url).toBe(`${apiOrigin}/api/student/mock-tests/attempts/attempt-id/integrity-event`);
    expect(JSON.parse(String(options?.body))).toMatchObject({
      eventId: 'event-uuid',
      reason: 'copy_detected',
      answers: {},
    });
  });

  it('loads every released results page without requesting answer or question data', async () => {
    const { getMyResults } = await import('../services/apiClient');
    const result = {
      _id: 'result-1',
      testName: 'MHT-CET Full Mock',
      subject: 'Mock Test',
      score: 72,
      totalMarks: 100,
      percentile: 84.5,
      duration: 3600,
      attemptedAt: '2026-12-25T10:00:00.000Z',
      correct: 36,
      incorrect: 4,
      unanswered: 10,
      totalQuestions: 50,
      subjectWiseScores: [{ subject: 'Physics', score: 24, maxScore: 30, percentage: 80 }],
    };
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ results: [result], hasMore: true }))
      .mockResolvedValueOnce(jsonResponse({
        results: [{ ...result, _id: 'result-2', testName: 'Physics Practice' }],
        hasMore: false,
      }));

    await expect(getMyResults('access-token')).resolves.toEqual([
      { ...result, subjectWiseScores: result.subjectWiseScores },
      { ...result, _id: 'result-2', testName: 'Physics Practice', subjectWiseScores: result.subjectWiseScores },
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${apiOrigin}/api/tests/my?view=history&page=1&limit=500`);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`${apiOrigin}/api/tests/my?view=history&page=2&limit=500`);
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer access-token');
  });

  it('rejects an incomplete results page rather than showing a partial history', async () => {
    const { getMyResults } = await import('../services/apiClient');
    fetchMock.mockResolvedValueOnce(jsonResponse({ results: [], hasMore: 'no' }));

    await expect(getMyResults('access-token'))
      .rejects.toThrow('The API did not return a complete examination history page.');
  });
});
