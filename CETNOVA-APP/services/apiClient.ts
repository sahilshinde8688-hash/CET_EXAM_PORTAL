export type AuthUser = {
  id: string;
  _id?: string;
  name: string;
  email: string;
  role: 'student';
  status?: string;
  branch?: string | null;
  batch?: number | string | null;
  phone?: string | null;
  mhcetId?: string | null;
  photo?: string | null;
  mustResetPassword?: boolean;
  totpEnabled?: boolean;
};

export type MfaChallenge = {
  requiresMfa: true;
  challengeToken: string;
  expiresAt: string;
  setupRequired: boolean;
  qrCodeDataUrl?: string;
  manualSecret?: string;
  deviceContext?: DeviceContext;
};

export type DeviceContext = {
  deviceId: string;
  deviceName: string;
  platform: 'android' | 'ios' | 'web';
};

export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
};

export type AuthSessionResponse = AuthUser & Partial<AuthTokens> & {
  sessionId: string;
  expiresAt: string;
  accessTokenExpiresAt?: string;
  inactivityTimeoutSeconds: number;
  absoluteExpiresAt?: string | null;
  persistentLogin?: boolean;
  backupCodes?: string[];
};

export type AuthenticatorSetup = {
  challengeToken: string;
  expiresAt: string;
  setupRequired: true;
  qrCodeDataUrl: string;
  manualSecret: string;
};

export type CurrentSessionResponse = {
  authenticated: true;
  expiresAt: string;
  accessTokenExpiresAt?: string;
  inactivityTimeoutSeconds: number;
  absoluteExpiresAt?: string | null;
  persistentLogin?: boolean;
  user: AuthUser;
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  accessToken?: string;
};

const REQUEST_TIMEOUT_MS = 15_000;
const CSRF_TTL_MS = 2 * 60 * 60 * 1000;
let csrfToken: string | null = null;

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part))) {
    return false;
  }

  const [first = -1, second = -1, third = -1, fourth = -1] = parts.map(Number);
  if ([first, second, third, fourth].some((octet) => octet > 255)) return false;

  return first === 10
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168);
}

function getApiBaseUrl(): string {
  const configuredWebUrl = isBrowser() && __DEV__
    ? process.env.EXPO_PUBLIC_WEB_API_URL?.trim()
    : undefined;
  const usesLocalWebApi = isBrowser()
    && __DEV__
    && ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const configuredUrl = configuredWebUrl
    || (usesLocalWebApi
      ? `http://${window.location.hostname}:5000`
      : process.env.EXPO_PUBLIC_API_URL?.trim());
  if (!configuredUrl) {
    throw new Error('Set EXPO_PUBLIC_API_URL to the CETNova API origin before signing in.');
  }

  let url: URL;
  try {
    url = new URL(configuredUrl);
  } catch {
    throw new Error('EXPO_PUBLIC_API_URL must be a valid HTTPS URL.');
  }

  const localHosts = new Set(['localhost', '127.0.0.1', '10.0.2.2']);
  const allowsLocalHttp = __DEV__
    && (localHosts.has(url.hostname) || isPrivateIpv4(url.hostname));
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && allowsLocalHttp)) {
    throw new Error('The CETNova API must use HTTPS except for local development.');
  }

  const basePath = url.pathname.replace(/\/+$/, '');
  const apiPath = basePath.endsWith('/api') ? basePath : `${basePath}/api`;
  return `${url.origin}${apiPath}`;
}

function isCsrfTokenFresh(token: string): boolean {
  const issuedAt = Number(token.split('.')[0]);
  return Number.isFinite(issuedAt)
    && issuedAt <= Date.now() + 60_000
    && Date.now() - issuedAt < CSRF_TTL_MS - 60_000;
}

async function requestCsrfToken(): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${getApiBaseUrl()}/auth/csrf`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: isBrowser() ? 'include' : 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
    const payload = await readJson(response);
    if (!response.ok) {
      throw new ApiError(getMessage(payload, 'Unable to prepare a secure request.'), response.status, getCode(payload));
    }

    const token = isRecord(payload) && typeof payload.csrfToken === 'string'
      ? payload.csrfToken
      : null;
    if (!token || !isCsrfTokenFresh(token)) {
      throw new Error('The API did not return a valid CSRF token.');
    }
    csrfToken = token;
    return token;
  } catch (error) {
    throw normalizeNetworkError(error);
  } finally {
    clearTimeout(timeout);
  }
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.accessToken) headers.Authorization = `Bearer ${options.accessToken}`;
  if (!['GET', 'HEAD'].includes(method)) {
    headers['X-CSRF-Token'] = csrfToken && isCsrfTokenFresh(csrfToken)
      ? csrfToken
      : await requestCsrfToken();
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${getApiBaseUrl()}${path}`, {
      method,
      headers,
      credentials: isBrowser() ? 'include' : 'omit',
      cache: 'no-store',
      signal: controller.signal,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const payload = await readJson(response);
    if (!response.ok) {
      throw new ApiError(getMessage(payload, `The request failed (${response.status}).`), response.status, getCode(payload));
    }
    return payload as T;
  } catch (error) {
    throw normalizeNetworkError(error);
  } finally {
    clearTimeout(timeout);
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new ApiError('The CETNova API returned an invalid response.', response.status);
  }
}

function normalizeNetworkError(error: unknown): Error {
  if (error instanceof ApiError) return error;
  if (error instanceof Error && error.name === 'AbortError') {
    return new Error('The request timed out. Check your connection and try again.');
  }
  if (error instanceof Error) return new Error(`Could not connect to CETNova: ${error.message}`);
  return new Error('Could not connect to CETNova. Check your connection and try again.');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getMessage(value: unknown, fallback: string): string {
  return isRecord(value) && typeof value.message === 'string' ? value.message : fallback;
}

function getCode(value: unknown): string | undefined {
  return isRecord(value) && typeof value.code === 'string' ? value.code : undefined;
}

export async function login(
  identifier: string,
  password: string,
  rememberMe: boolean,
  nativeSession = !isBrowser(),
  deviceContext?: DeviceContext,
): Promise<MfaChallenge | AuthSessionResponse> {
  const response = await request<Partial<MfaChallenge & AuthSessionResponse>>('/auth/login', {
    method: 'POST',
    body: {
      email: identifier,
      password,
      rememberMe,
      ...(nativeSession ? { nativeSession: true, ...deviceContext } : {}),
    },
  });
  if (response.requiresMfa === true && typeof response.challengeToken === 'string') {
    return {
      ...response,
      ...(nativeSession && deviceContext ? { deviceContext } : {}),
    } as MfaChallenge;
  }
  if (
    typeof response.id !== 'string'
    || typeof response.name !== 'string'
    || typeof response.email !== 'string'
    || typeof response.sessionId !== 'string'
    || typeof response.expiresAt !== 'string'
    || (nativeSession && (typeof response.accessToken !== 'string' || typeof response.refreshToken !== 'string'))
  ) {
    throw new Error('The API did not return a complete authenticated session.');
  }
  return response as AuthSessionResponse;
}

export async function verifyMfa(
  challengeToken: string,
  code: string,
  nativeSession = !isBrowser(),
  deviceContext?: DeviceContext,
): Promise<AuthSessionResponse> {
  const response = await request<Partial<AuthSessionResponse>>('/auth/mfa/verify', {
    method: 'POST',
    body: {
      challengeToken,
      code,
      ...(nativeSession ? { nativeSession: true, ...deviceContext } : {}),
    },
  });
  if (
    (nativeSession && (typeof response.accessToken !== 'string' || typeof response.refreshToken !== 'string'))
    || typeof response.id !== 'string'
    || typeof response.name !== 'string'
    || typeof response.email !== 'string'
  ) {
    throw new Error(nativeSession
      ? 'MFA succeeded, but the API did not return a complete native session.'
      : 'MFA succeeded, but the API did not return a complete browser session.');
  }
  return response as AuthSessionResponse;
}

export async function getCurrentSession(accessToken?: string): Promise<CurrentSessionResponse> {
  return request<CurrentSessionResponse>('/auth/session', { accessToken });
}

export async function startAuthenticatorSetup(accessToken: string, currentPassword: string): Promise<AuthenticatorSetup> {
  const response = await request<Partial<AuthenticatorSetup>>('/auth/mfa/setup', {
    method: 'POST',
    body: { currentPassword },
    accessToken,
  });
  if (
    typeof response.challengeToken !== 'string'
    || typeof response.qrCodeDataUrl !== 'string'
    || typeof response.manualSecret !== 'string'
  ) {
    throw new Error('The API did not return the authenticator setup details.');
  }
  return response as AuthenticatorSetup;
}

export async function verifyAuthenticatorSetup(
  accessToken: string,
  challengeToken: string,
  code: string,
): Promise<string[]> {
  const response = await request<{ success?: boolean; backupCodes?: string[] }>('/auth/mfa/setup/verify', {
    method: 'POST',
    body: { challengeToken, code },
    accessToken,
  });
  if (response.success !== true || !Array.isArray(response.backupCodes)) {
    throw new Error('The API did not confirm authenticator setup.');
  }
  return response.backupCodes;
}

export async function disableAuthenticator(
  accessToken: string,
  currentPassword: string,
  code: string,
): Promise<void> {
  const response = await request<{ success?: boolean }>('/auth/mfa/disable', {
    method: 'POST',
    body: { currentPassword, code },
    accessToken,
  });
  if (response.success !== true) throw new Error('The API did not confirm authenticator removal.');
}

export type StudentExamResult = {
  _id: string;
  testName: string;
  subject: string;
  score: number;
  totalMarks: number;
  percentile: number;
  duration: number;
  attemptedAt: string;
  correct: number;
  incorrect: number;
  unanswered: number;
  totalQuestions: number;
  subjectWiseScores: Array<{
    subject: string;
    score: number;
    maxScore: number;
    percentage: number;
  }>;
};

export type StudentReviewQuestion = {
  _id: string;
  text: string;
  options: unknown[];
  correctIndex: number;
  solution?: string;
  imageUrl?: string;
  imageAltText?: string;
  subject?: string;
  chapter?: string;
  topic?: string;
};

export type StudentExamReview = {
  result: StudentExamResult & {
    answers: Record<string, number | string>;
  };
  questions: StudentReviewQuestion[];
};

function resultNumber(value: unknown, field: string): number {
  if (value === null || value === undefined) return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`The examination result contains an invalid ${field}.`);
  }
  return parsed;
}

function parseStudentExamResult(value: unknown): StudentExamResult {
  if (!isRecord(value)) throw new Error('The examination history contains an invalid result.');
  const id = typeof value._id === 'string' ? value._id : value.id;
  if (typeof id !== 'string' || !id || typeof value.attemptedAt !== 'string') {
    throw new Error('The examination history contains an incomplete result.');
  }

  const subjectWiseScores = value.subjectWiseScores ?? [];
  if (!Array.isArray(subjectWiseScores)) {
    throw new Error('The examination result contains an invalid subject breakdown.');
  }

  return {
    _id: id,
    testName: typeof value.testName === 'string' && value.testName ? value.testName : 'Examination',
    subject: typeof value.subject === 'string' && value.subject ? value.subject : 'General',
    score: resultNumber(value.score, 'score'),
    totalMarks: resultNumber(value.totalMarks, 'total marks'),
    percentile: resultNumber(value.percentile, 'percentile'),
    duration: resultNumber(value.duration, 'duration'),
    attemptedAt: value.attemptedAt,
    correct: resultNumber(value.correct, 'correct answer count'),
    incorrect: resultNumber(value.incorrect, 'incorrect answer count'),
    unanswered: resultNumber(value.unanswered, 'unanswered count'),
    totalQuestions: resultNumber(value.totalQuestions, 'question count'),
    subjectWiseScores: subjectWiseScores.map((item) => {
      if (!isRecord(item)) throw new Error('The examination result contains an invalid subject breakdown.');
      return {
        subject: typeof item.subject === 'string' ? item.subject : 'Subject',
        score: resultNumber(item.score, 'subject score'),
        maxScore: resultNumber(item.maxScore, 'subject total marks'),
        percentage: resultNumber(item.percentage, 'subject percentage'),
      };
    }),
  };
}

export async function getMyResults(accessToken?: string): Promise<StudentExamResult[]> {
  const allResults: StudentExamResult[] = [];
  let page = 1;

  while (true) {
    const response = await request<unknown>(
      `/tests/my?view=history&page=${page}&limit=500`,
      { accessToken },
    );
    if (!isRecord(response) || !Array.isArray(response.results) || typeof response.hasMore !== 'boolean') {
      throw new Error('The API did not return a complete examination history page.');
    }
    allResults.push(...response.results.map(parseStudentExamResult));
    if (!response.hasMore) return allResults;
    page += 1;
  }
}

export async function getStudentExamReview(
  resultId: string,
  accessToken?: string,
): Promise<StudentExamReview> {
  const response = await request<unknown>(
    `/tests/${encodeURIComponent(resultId)}/review`,
    { accessToken },
  );
  if (!isRecord(response) || !isRecord(response.result) || !Array.isArray(response.questions)) {
    throw new Error('The API did not return a complete examination review.');
  }

  const result = parseStudentExamResult(response.result);
  if (result._id !== resultId) {
    throw new Error('The API returned a different examination result.');
  }
  const answers = response.result.answers;
  if (!isRecord(answers)) {
    throw new Error('The examination review did not include your saved answers.');
  }

  const questions = response.questions.map((value): StudentReviewQuestion => {
    if (
      !isRecord(value)
      || typeof value._id !== 'string'
      || typeof value.text !== 'string'
      || !Array.isArray(value.options)
      || !Number.isInteger(Number(value.correctIndex))
      || Number(value.correctIndex) < 0
      || Number(value.correctIndex) >= value.options.length
    ) {
      throw new Error('The examination review contains an incomplete question.');
    }

    return {
      _id: value._id,
      text: value.text,
      options: value.options,
      correctIndex: Number(value.correctIndex),
      ...(typeof value.solution === 'string' ? { solution: value.solution } : {}),
      ...(typeof value.imageUrl === 'string' ? { imageUrl: value.imageUrl } : {}),
      ...(typeof value.imageAltText === 'string' ? { imageAltText: value.imageAltText } : {}),
      ...(typeof value.subject === 'string' ? { subject: value.subject } : {}),
      ...(typeof value.chapter === 'string' ? { chapter: value.chapter } : {}),
      ...(typeof value.topic === 'string' ? { topic: value.topic } : {}),
    };
  });

  const questionIds = response.result.questionIds;
  if (
    questions.length === 0
    || (result.totalQuestions > 0 && result.totalQuestions !== questions.length)
    || new Set(questions.map(question => question._id)).size !== questions.length
    || (Array.isArray(questionIds)
      && (questionIds.length !== questions.length
        || questionIds.some((id, index) => id !== questions[index]?._id)))
  ) {
    throw new Error('The examination review questions could not be loaded completely.');
  }

  const savedAnswers: Record<string, number | string> = {};
  for (const [questionId, answer] of Object.entries(answers)) {
    if (typeof answer === 'number' || typeof answer === 'string') {
      savedAnswers[questionId] = answer;
    }
  }
  return {
    result: { ...result, answers: savedAnswers },
    questions,
  };
}

export async function refreshSession(
  refreshToken?: string,
  nativeSession = !isBrowser(),
): Promise<AuthSessionResponse> {
  const response = await request<Partial<AuthSessionResponse> & { user?: AuthUser }>('/auth/refresh', {
    method: 'POST',
    body: nativeSession ? { nativeSession: true, refreshToken } : {},
  });
  if (!response.user) {
    throw new Error('The API did not return a refreshed session.');
  }
  if (
    nativeSession
    && (typeof response.accessToken !== 'string' || typeof response.refreshToken !== 'string')
  ) {
    throw new Error('The API did not return a refreshed native session.');
  }
  return {
    ...response,
    ...response.user,
  } as AuthSessionResponse;
}

export async function logout(
  accessToken?: string,
  refreshToken?: string,
  nativeSession = !isBrowser(),
): Promise<void> {
  await request('/auth/logout', {
    method: 'POST',
    body: nativeSession ? { refreshToken } : {},
    accessToken,
  });
}

export type AccountSession = {
  id: string;
  deviceId: string | null;
  deviceName: string;
  platform: string;
  browser: string;
  operatingSystem: string;
  loginAt: string;
  lastActivity: string;
  expiresAt: string;
  absoluteExpiresAt: string | null;
  isCurrent: boolean;
  isActive: boolean;
};

export async function getAccountSessions(accessToken: string): Promise<AccountSession[]> {
  const response = await request<{ sessions?: AccountSession[] }>('/auth/sessions', { accessToken });
  if (!Array.isArray(response.sessions)) throw new Error('The API did not return your signed-in devices.');
  return response.sessions;
}

export async function revokeAccountSession(accessToken: string, sessionId: string): Promise<void> {
  const response = await request<{ success?: boolean }>(`/auth/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    accessToken,
  });
  if (response.success !== true) throw new Error('The API did not confirm that device was signed out.');
}

export async function logoutAllDevices(accessToken: string): Promise<void> {
  const response = await request<{ success?: boolean }>('/auth/logout-all', {
    method: 'POST',
    body: {},
    accessToken,
  });
  if (response.success !== true) throw new Error('The API did not confirm all devices were signed out.');
}

export async function resetPassword(accessToken: string | undefined, newPassword: string): Promise<void> {
  const response = await request<{ success?: boolean }>('/users/reset-password', {
    method: 'POST',
    body: { newPassword },
    accessToken,
  });
  if (response.success !== true) {
    throw new Error('The API did not confirm the password update.');
  }
}

export type RegistrationInput = {
  name: string;
  email: string;
  phone: string;
  branch: 'Byculla' | 'Worli' | 'Prabhadevi';
  batch: 1 | 2;
  classLevel: 'Class 11' | 'Class 12';
};

export type AssignedExam = {
  _id: string;
  mockTestId: string;
  mockTestName: string;
  subject?: string;
  examType?: string;
  chapters?: string[];
  questionCount?: number;
  totalMarks?: number;
  startDateTime: string;
  endDateTime: string;
  timeZone?: string;
  duration: number;
  attemptLimit: number | null;
  maxViolations?: number;
  attemptsRemaining?: number | null;
  hasSubmittedAttempt?: boolean;
  status: string;
  activeAttemptId?: string | null;
  allowResume: boolean;
  allowBackNavigation: boolean;
}

export type AssignedExamQuestion = {
  _id: string;
  text: string;
  options: unknown[];
  imageUrl?: string;
  imageAltText?: string;
  subject?: string;
  chapter?: string;
  topic?: string;
  marks?: number;
  negativeMarks?: number;
}

export type StartedAssignedExam = {
  success: boolean;
  assignment: AssignedExam;
  attempt: {
    _id: string;
    startedAt: string;
    attemptNumber?: number;
    status: 'in_progress' | 'submitted' | 'expired';
    questionIds: string[];
    answers: Record<string, number>;
    timeSpent: number;
  };
  questions: AssignedExamQuestion[];
  resumed: boolean;
}

export type SubmittedAssignedExam = {
  success: boolean;
  message: string;
  attempt: {
    _id: string;
    status: 'submitted' | 'expired';
  };
  result?: {
    score: number;
    totalMarks: number;
  };
}

export async function getAssignedExams(accessToken?: string): Promise<AssignedExam[]> {
  const response = await request<{ success: boolean; assignments: AssignedExam[] }>(
    '/student/mock-tests/assigned',
    { accessToken },
  );
  if (response.success !== true || !Array.isArray(response.assignments)) {
    throw new Error('The API did not return assigned exams.');
  }
  return response.assignments;
}

export async function startAssignedExam(
  assignmentId: string,
  accessToken?: string,
): Promise<StartedAssignedExam> {
  const response = await request<StartedAssignedExam>(
    `/student/mock-tests/${encodeURIComponent(assignmentId)}/start`,
    { method: 'POST', accessToken, body: {} },
  );
  if (
    response.success !== true
    || !response.attempt?._id
    || !Array.isArray(response.attempt.questionIds)
    || !Array.isArray(response.questions)
    || response.questions.length !== response.attempt.questionIds.length
    || response.questions.some((question, index) => question._id !== response.attempt.questionIds[index])
  ) {
    throw new Error('The assigned exam questions could not be loaded completely. Please retry.');
  }
  return response;
}

export async function saveAssignedExamProgress(
  attemptId: string,
  answers: Record<string, number>,
  timeSpent: number,
  accessToken?: string,
): Promise<void> {
  const response = await request<{ success: boolean }>(
    `/student/mock-tests/attempts/${encodeURIComponent(attemptId)}/progress`,
    { method: 'PUT', accessToken, body: { answers, timeSpent } },
  );
  if (response.success !== true) {
    throw new Error('The API did not confirm that your exam progress was saved.');
  }
}

export type ExamIntegrityEventReason =
  | 'copy_detected'
  | 'app_background'
  | 'app_foreground'
  | 'system_ui_visible'
  | 'screenshot_detected'
  | 'screen_recording_detected'
  | 'screen_recording_stopped'
  | 'network_disconnected'
  | 'network_reconnected'
  | 'unexpected_exam_exit';

export type ReportedExamIntegrityEvent = {
  success: boolean;
  event: {
    id: string;
    reason: ExamIntegrityEventReason;
    violationNumber: number | null;
    outsideSeconds: number;
    examStatus: string;
    autoSubmitted: boolean;
    occurredAt: string;
    receivedAt?: string;
  };
  violationCount: number;
  maxViolations: number;
  autoSubmitted: boolean;
  outsideExamSeconds: number;
};

export async function reportAssignedExamIntegrityEvent(
  attemptId: string,
  eventId: string,
  reason: ExamIntegrityEventReason,
  answers: Record<string, number>,
  occurredAt: string,
  accessToken?: string,
): Promise<ReportedExamIntegrityEvent> {
  const response = await request<ReportedExamIntegrityEvent>(
    `/student/mock-tests/attempts/${encodeURIComponent(attemptId)}/integrity-event`,
    { method: 'POST', accessToken, body: { eventId, reason, answers, occurredAt } },
  );
  if (
    response.success !== true
    || !response.event?.id
    || !Number.isInteger(response.violationCount)
    || !Number.isInteger(response.maxViolations)
  ) {
    throw new Error('The API did not confirm the exam integrity event.');
  }
  return response;
}

export async function submitAssignedExam(
  attemptId: string,
  answers: Record<string, number>,
  timeSpent: number,
  accessToken?: string,
): Promise<SubmittedAssignedExam> {
  const response = await request<SubmittedAssignedExam>(
    `/student/mock-tests/attempts/${encodeURIComponent(attemptId)}/submit`,
    { method: 'POST', accessToken, body: { answers, timeSpent } },
  );
  if (response.success !== true || !response.attempt?._id) {
    throw new Error('The API did not confirm that your exam was submitted.');
  }
  return response;
}

export async function register(input: RegistrationInput): Promise<void> {
  const response = await request<{ success?: boolean }>('/auth/register', {
    method: 'POST',
    body: input,
  });
  if (response.success !== true) {
    throw new Error('The API did not confirm the registration request.');
  }
}
