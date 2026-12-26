import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { Platform } from 'react-native';

import {
  ApiError,
  getCurrentSession,
  login as requestLogin,
  logout as requestLogout,
  resetPassword as requestPasswordReset,
  refreshSession,
  register as requestRegistration,
  verifyMfa as requestMfaVerification,
} from '@/services/apiClient';
import type {
  AuthSessionResponse,
  AuthTokens,
  AuthUser,
  MfaChallenge,
  RegistrationInput,
} from '@/services/apiClient';

type AuthStatus = 'loading' | 'restore-error' | 'signed-out' | 'authenticating' | 'mfa-required' | 'signed-in';

type AuthContextValue = {
  status: AuthStatus;
  user: AuthUser | null;
  withAccessToken: <T>(operation: (accessToken: string) => Promise<T>) => Promise<T>;
  challenge: MfaChallenge | null;
  recoveryCodes: string[] | null;
  error: string | null;
  beginLogin: (identifier: string, password: string, rememberMe: boolean) => Promise<void>;
  verifyMfa: (code: string) => Promise<void>;
  clearRecoveryCodes: () => void;
  clearChallenge: () => void;
  register: (input: RegistrationInput) => Promise<void>;
  resetPassword: (newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  retryRestore: () => Promise<void>;
};

const SESSION_STORAGE_KEY = 'cetnova.native-session.v1';
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [tokens, setTokens] = useState<AuthTokens | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [rememberSession, setRememberSession] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loginInFlight = useRef(false);
  const mfaVerificationInFlight = useRef(false);
  const refreshInFlight = useRef<Promise<AuthSessionResponse> | null>(null);

  const restoreSession = useCallback(async () => {
    setStatus('loading');
    setError(null);
    if (Platform.OS === 'web') {
      setTokens(null);
      setUser(null);
      setStatus('signed-out');
      return;
    }

    try {
      const saved = await SecureStore.getItemAsync(SESSION_STORAGE_KEY);
      if (!saved) {
        setTokens(null);
        setUser(null);
        setStatus('signed-out');
        return;
      }

      const storedTokens = parseStoredTokens(saved);
      if (!storedTokens) {
        await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
        setTokens(null);
        setUser(null);
        setStatus('signed-out');
        return;
      }

      try {
        const session = await getCurrentSession(storedTokens.accessToken);
        setTokens(storedTokens);
        setUser(session.user);
        setStatus('signed-in');
        return;
      } catch (sessionError) {
        if (!isUnauthorized(sessionError)) throw sessionError;
      }

      try {
        const refreshed = await refreshSession(storedTokens.refreshToken);
        const nextTokens = { accessToken: refreshed.accessToken, refreshToken: refreshed.refreshToken };
        const session = await getCurrentSession(nextTokens.accessToken);
        await SecureStore.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(nextTokens));
        setTokens(nextTokens);
        setUser(session.user);
        setStatus('signed-in');
      } catch (refreshError) {
        if (isUnauthorized(refreshError)) {
          await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
          setTokens(null);
          setUser(null);
          setStatus('signed-out');
          return;
        }
        throw refreshError;
      }
    } catch (restoreError) {
      setError(errorMessage(restoreError));
      setStatus('restore-error');
    }
  }, []);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  const beginLogin = useCallback(async (identifier: string, password: string, rememberMe: boolean) => {
    if (Platform.OS === 'web') {
      throw new Error('Secure sign-in is available in the CETNova Android app, not the web preview.');
    }
    if (loginInFlight.current) return;
    loginInFlight.current = true;
    setError(null);
    setChallenge(null);
    setRecoveryCodes(null);
    setRememberSession(false);
    setStatus('authenticating');
    try {
      const nextChallenge = await requestLogin(identifier, password, rememberMe);
      setChallenge(nextChallenge);
      setRememberSession(rememberMe);
      setStatus('mfa-required');
    } catch (loginError) {
      setStatus('signed-out');
      throw loginError;
    } finally {
      loginInFlight.current = false;
    }
  }, []);

  const verifyMfa = useCallback(async (code: string) => {
    if (Platform.OS === 'web') {
      throw new Error('Secure sign-in is available in the CETNova Android app, not the web preview.');
    }
    if (!challenge) throw new Error('Your verification request expired. Please sign in again.');
    if (mfaVerificationInFlight.current) return;
    mfaVerificationInFlight.current = true;
    setError(null);
    try {
      const result = await requestMfaVerification(challenge.challengeToken, code);
      const nextTokens = { accessToken: result.accessToken, refreshToken: result.refreshToken };

      if (rememberSession) {
        try {
          await SecureStore.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(nextTokens));
        } catch (storageError) {
          let revokeError: unknown = null;
          try {
            await requestLogout(nextTokens.accessToken, nextTokens.refreshToken);
          } catch (error) {
            revokeError = error;
          }
          const detail = errorMessage(storageError);
          if (revokeError) {
            throw new Error(`Secure session storage failed (${detail}), and the server could not confirm logout (${errorMessage(revokeError)}).`);
          }
          throw new Error(`Secure session storage failed (${detail}). The new server session was revoked.`);
        }
      }

      setTokens(nextTokens);
      setUser(result);
      setChallenge(null);
      setRememberSession(false);
      setRecoveryCodes(result.backupCodes?.length ? result.backupCodes : null);
      setStatus('signed-in');
    } finally {
      mfaVerificationInFlight.current = false;
    }
  }, [challenge, rememberSession]);

  const clearRecoveryCodes = useCallback(() => setRecoveryCodes(null), []);
  const clearChallenge = useCallback(() => {
    setChallenge(null);
    setRememberSession(false);
    setError(null);
    setStatus('signed-out');
  }, []);

  const register = useCallback(async (input: RegistrationInput) => {
    setError(null);
    await requestRegistration(input);
  }, []);

  const resetPassword = useCallback(async (newPassword: string) => {
    if (!tokens) throw new Error('Your session expired. Please sign in again.');
    await requestPasswordReset(tokens.accessToken, newPassword);
    const session = await getCurrentSession(tokens.accessToken);
    setUser(session.user);
  }, [tokens]);

  const logout = useCallback(async () => {
    const currentTokens = tokens;
    await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
    setTokens(null);
    setUser(null);
    setChallenge(null);
    setRememberSession(false);
    setRecoveryCodes(null);
    setError(null);
    setStatus('signed-out');

    if (currentTokens) {
      try {
        await requestLogout(currentTokens.accessToken, currentTokens.refreshToken);
      } catch (logoutError) {
        throw new Error(`You are signed out on this device, but server-side session revocation was not confirmed: ${errorMessage(logoutError)}`);
      }
    }
  }, [tokens]);

  const withAccessToken = useCallback(async <T,>(
    operation: (accessToken: string) => Promise<T>,
  ): Promise<T> => {
    if (!tokens) throw new Error('Your session expired. Please sign in again.');

    try {
      return await operation(tokens.accessToken);
    } catch (requestError) {
      if (!(requestError instanceof ApiError) || requestError.status !== 401) {
        throw requestError;
      }
    }

    let refreshRequest = refreshInFlight.current;
    if (!refreshRequest) {
      refreshRequest = refreshSession(tokens.refreshToken);
      refreshInFlight.current = refreshRequest;
    }
    let refreshed: AuthSessionResponse;
    try {
      refreshed = await refreshRequest;
    } catch (refreshError) {
      if (isUnauthorized(refreshError)) {
        await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
        setTokens(null);
        setUser(null);
        setChallenge(null);
        setRecoveryCodes(null);
        setRememberSession(false);
        setStatus('signed-out');
        throw new Error('Your session expired. Please sign in again.');
      }
      throw refreshError;
    } finally {
      if (refreshInFlight.current === refreshRequest) refreshInFlight.current = null;
    }

    const nextTokens = {
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
    };
    const storedSession = await SecureStore.getItemAsync(SESSION_STORAGE_KEY);
    if (storedSession) {
      await SecureStore.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(nextTokens));
    }
    setTokens(nextTokens);
    setUser(refreshed);
    return operation(nextTokens.accessToken);
  }, [tokens]);

  const value = useMemo<AuthContextValue>(() => ({
    status,
    user,
    withAccessToken,
    challenge,
    recoveryCodes,
    error,
    beginLogin,
    verifyMfa,
    clearRecoveryCodes,
    clearChallenge,
    register,
    resetPassword,
    logout,
    retryRestore: restoreSession,
  }), [
    status,
    user,
    withAccessToken,
    challenge,
    recoveryCodes,
    error,
    beginLogin,
    verifyMfa,
    clearRecoveryCodes,
    clearChallenge,
    register,
    resetPassword,
    logout,
    restoreSession,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider.');
  return context;
}

function parseStoredTokens(value: string): AuthTokens | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      typeof parsed === 'object'
      && parsed !== null
      && 'accessToken' in parsed
      && 'refreshToken' in parsed
      && typeof parsed.accessToken === 'string'
      && typeof parsed.refreshToken === 'string'
      && parsed.accessToken.length > 0
      && parsed.refreshToken.length > 0
    ) {
      return { accessToken: parsed.accessToken, refreshToken: parsed.refreshToken };
    }
    return null;
  } catch {
    return null;
  }
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && [401, 403].includes(error.status);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.';
}
