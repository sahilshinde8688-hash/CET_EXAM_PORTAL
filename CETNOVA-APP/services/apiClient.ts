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
};

export type MfaChallenge = {
  requiresMfa: true;
  challengeToken: string;
  expiresAt: string;
  setupRequired: boolean;
  qrCodeDataUrl?: string;
  manualSecret?: string;
};

export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
};

export type AuthSessionResponse = AuthUser & AuthTokens & {
  sessionId: string;
  expiresAt: string;
  inactivityTimeoutSeconds: number;
  backupCodes?: string[];
};

export type CurrentSessionResponse = {
  authenticated: true;
  expiresAt: string;
  inactivityTimeoutSeconds: number;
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

function getApiBaseUrl(): string {
  const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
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
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localHosts.has(url.hostname))) {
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
      credentials: 'omit',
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
      credentials: 'omit',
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
): Promise<MfaChallenge> {
  const response = await request<Partial<MfaChallenge>>('/auth/login', {
    method: 'POST',
    body: { email: identifier, password, rememberMe, nativeSession: true },
  });
  if (response.requiresMfa !== true || typeof response.challengeToken !== 'string') {
    throw new Error('The API did not return the expected MFA challenge.');
  }
  return response as MfaChallenge;
}

export async function verifyMfa(challengeToken: string, code: string): Promise<AuthSessionResponse> {
  const response = await request<Partial<AuthSessionResponse>>('/auth/mfa/verify', {
    method: 'POST',
    body: { challengeToken, code, nativeSession: true },
  });
  if (
    typeof response.accessToken !== 'string'
    || typeof response.refreshToken !== 'string'
    || typeof response.id !== 'string'
    || typeof response.name !== 'string'
    || typeof response.email !== 'string'
  ) {
    throw new Error('MFA succeeded, but the API did not return a complete native session.');
  }
  return response as AuthSessionResponse;
}

export async function getCurrentSession(accessToken: string): Promise<CurrentSessionResponse> {
  return request<CurrentSessionResponse>('/auth/session', { accessToken });
}

export async function refreshSession(refreshToken: string): Promise<AuthSessionResponse> {
  const response = await request<Partial<AuthSessionResponse> & { user?: AuthUser }>('/auth/refresh', {
    method: 'POST',
    body: { nativeSession: true, refreshToken },
  });
  if (
    typeof response.accessToken !== 'string'
    || typeof response.refreshToken !== 'string'
    || !response.user
  ) {
    throw new Error('The API did not return a refreshed native session.');
  }
  return {
    ...response,
    ...response.user,
  } as AuthSessionResponse;
}

export async function logout(accessToken: string, refreshToken: string): Promise<void> {
  await request('/auth/logout', {
    method: 'POST',
    body: { refreshToken },
    accessToken,
  });
}

export async function resetPassword(accessToken: string, newPassword: string): Promise<void> {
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
};

export async function register(input: RegistrationInput): Promise<void> {
  const response = await request<{ success?: boolean }>('/auth/register', {
    method: 'POST',
    body: input,
  });
  if (response.success !== true) {
    throw new Error('The API did not confirm the registration request.');
  }
}
