import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { AppState, Platform } from 'react-native';

import {
  ApiError,
  getCurrentSession,
  logoutAllDevices as requestLogoutAllDevices,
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
  DeviceContext,
  MfaChallenge,
  RegistrationInput,
} from '@/services/apiClient';

type AuthStatus = 'loading' | 'restore-error' | 'signed-out' | 'authenticating' | 'mfa-required' | 'signed-in';

type AuthContextValue = {
  status: AuthStatus;
  user: AuthUser | null;
  biometricsEnabled: boolean;
  withAccessToken: <T>(operation: (accessToken: string | undefined) => Promise<T>) => Promise<T>;
  enableBiometricUnlock: () => Promise<void>;
  disableBiometricUnlock: () => Promise<void>;
  logoutEverywhere: () => Promise<void>;
  refreshCurrentUser: () => Promise<void>;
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
const DEVICE_ID_STORAGE_KEY = 'cetnova.device-id.v1';
const BIOMETRIC_UNLOCK_KEY = 'cetnova.biometric-unlock.v1';
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [tokens, setTokens] = useState<AuthTokens | null>(null);
  const [accessTokenExpiresAt, setAccessTokenExpiresAt] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [biometricsEnabled, setBiometricsEnabled] = useState(false);
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tokensRef = useRef<AuthTokens | null>(null);
  const loginInFlight = useRef(false);
  const mfaVerificationInFlight = useRef(false);
  const refreshInFlight = useRef<Promise<AuthSessionResponse> | null>(null);

  const updateTokens = useCallback((value: AuthTokens | null) => {
    tokensRef.current = value;
    setTokens(value);
  }, []);

  const refreshSessionOnce = useCallback(async (refreshToken?: string, nativeSession = Platform.OS !== 'web') => {
    let refreshRequest = refreshInFlight.current;
    if (!refreshRequest) {
      refreshRequest = refreshSession(
        nativeSession ? tokensRef.current?.refreshToken || refreshToken : refreshToken,
        nativeSession,
      );
      refreshInFlight.current = refreshRequest;
    }
    try {
      const refreshed = await refreshRequest;
      if (nativeSession && refreshed.accessToken && refreshed.refreshToken) {
        tokensRef.current = { accessToken: refreshed.accessToken, refreshToken: refreshed.refreshToken };
      }
      return refreshed;
    } finally {
      if (refreshInFlight.current === refreshRequest) refreshInFlight.current = null;
    }
  }, []);

  const restoreSession = useCallback(async () => {
    setStatus('loading');
    setError(null);
    if (Platform.OS === 'web') {
      updateTokens(null);
      try {
        const session = await getCurrentSession();
        setAccessTokenExpiresAt(session.accessTokenExpiresAt || null);
        setUser(session.user);
        setStatus('signed-in');
      } catch (sessionError) {
        if (isUnauthorized(sessionError)) {
          setUser(null);
          setAccessTokenExpiresAt(null);
          setStatus('signed-out');
          return;
        }
        setError(errorMessage(sessionError));
        setStatus('restore-error');
      }
      return;
    }

    try {
      const saved = await SecureStore.getItemAsync(SESSION_STORAGE_KEY);
      const biometricValue = await SecureStore.getItemAsync(BIOMETRIC_UNLOCK_KEY);
      setBiometricsEnabled(biometricValue === 'enabled');
      if (!saved) {
        updateTokens(null);
        setAccessTokenExpiresAt(null);
        setUser(null);
        setStatus('signed-out');
        return;
      }

      const storedTokens = parseStoredTokens(saved);
      if (!storedTokens) {
        await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
        updateTokens(null);
        setAccessTokenExpiresAt(null);
        setUser(null);
        setStatus('signed-out');
        return;
      }

      if (biometricValue === 'enabled') {
        const biometricResult = await LocalAuthentication.authenticateAsync({
          promptMessage: 'Unlock your CETNova session',
          cancelLabel: 'Use password',
          disableDeviceFallback: false,
        });
        if (!biometricResult.success) {
          updateTokens(null);
          setAccessTokenExpiresAt(null);
          setUser(null);
          setStatus('signed-out');
          return;
        }
      }

      try {
        const session = await getCurrentSession(storedTokens.accessToken);
        if (session.persistentLogin !== true) {
          await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
          updateTokens(null);
          setAccessTokenExpiresAt(null);
          setUser(null);
          setStatus('signed-out');
          return;
        }
        updateTokens(storedTokens);
        setAccessTokenExpiresAt(session.accessTokenExpiresAt || null);
        setUser(session.user);
        setStatus('signed-in');
        return;
      } catch (sessionError) {
        if (!isUnauthorized(sessionError)) throw sessionError;
      }

      try {
        const refreshed = await refreshSessionOnce(storedTokens.refreshToken);
        const nextTokens = requireAuthTokens(refreshed);
        const session = await getCurrentSession(nextTokens.accessToken);
        if (refreshed.persistentLogin === true && session.persistentLogin === true) {
          await saveNativeTokens(nextTokens);
        } else {
          await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
        }
        updateTokens(nextTokens);
        setAccessTokenExpiresAt(refreshed.accessTokenExpiresAt || session.accessTokenExpiresAt || null);
        setUser(session.user);
        setStatus('signed-in');
      } catch (refreshError) {
        if (isUnauthorized(refreshError)) {
          await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
          updateTokens(null);
          setAccessTokenExpiresAt(null);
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
  }, [refreshSessionOnce, updateTokens]);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  const beginLogin = useCallback(async (identifier: string, password: string, rememberMe: boolean) => {
    if (loginInFlight.current) return;
    loginInFlight.current = true;
    setError(null);
    setChallenge(null);
    setRecoveryCodes(null);
    setStatus('authenticating');
    try {
      const isNative = Platform.OS !== 'web';
      const deviceContext = isNative ? await getDeviceContext() : undefined;
      const result = await requestLogin(identifier, password, rememberMe, isNative, deviceContext);
      if (isMfaChallenge(result)) {
        setChallenge(result);
        setStatus('mfa-required');
        return;
      }

      const nextTokens = isNative ? requireAuthTokens(result) : null;
      if (isNative && result.persistentLogin === true && nextTokens) {
        await saveNativeTokensOrRevoke(nextTokens);
      } else if (isNative) {
        await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
      }
      updateTokens(nextTokens);
      setAccessTokenExpiresAt(result.accessTokenExpiresAt || null);
      setUser(result);
      setStatus('signed-in');
    } catch (loginError) {
      setStatus('signed-out');
      throw loginError;
    } finally {
      loginInFlight.current = false;
    }
  }, [updateTokens]);

  const verifyMfa = useCallback(async (code: string) => {
    if (!challenge) throw new Error('Your verification request expired. Please sign in again.');
    if (mfaVerificationInFlight.current) return;
    mfaVerificationInFlight.current = true;
    setError(null);
    try {
      const isNative = Platform.OS !== 'web';
      const result = await requestMfaVerification(challenge.challengeToken, code, isNative, challenge.deviceContext);
      const nextTokens = result.accessToken && result.refreshToken
        ? { accessToken: result.accessToken, refreshToken: result.refreshToken }
        : null;

      if (isNative && result.persistentLogin === true && nextTokens) {
        await saveNativeTokensOrRevoke(nextTokens);
      } else if (isNative) {
        await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
      }

      updateTokens(nextTokens);
      setAccessTokenExpiresAt(result.accessTokenExpiresAt || null);
      setUser(result);
      setChallenge(null);
      setRecoveryCodes(result.backupCodes?.length ? result.backupCodes : null);
      setStatus('signed-in');
    } finally {
      mfaVerificationInFlight.current = false;
    }
  }, [challenge, updateTokens]);

  const clearRecoveryCodes = useCallback(() => setRecoveryCodes(null), []);
  const enableBiometricUnlock = useCallback(async () => {
    if (Platform.OS === 'web') throw new Error('Biometric unlock is available in the CETNova mobile app.');
    if (!await SecureStore.getItemAsync(SESSION_STORAGE_KEY)) {
      throw new Error('Enable “Keep me signed in” before setting up biometric unlock.');
    }
    if (!await LocalAuthentication.hasHardwareAsync() || !await LocalAuthentication.isEnrolledAsync()) {
      throw new Error('Set up Face ID or a fingerprint on this device before enabling biometric unlock.');
    }
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Confirm biometric unlock for CETNova',
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    });
    if (!result.success) throw new Error('Biometric verification was cancelled or could not be completed.');
    await SecureStore.setItemAsync(BIOMETRIC_UNLOCK_KEY, 'enabled', {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    setBiometricsEnabled(true);
  }, []);
  const disableBiometricUnlock = useCallback(async () => {
    await SecureStore.deleteItemAsync(BIOMETRIC_UNLOCK_KEY);
    setBiometricsEnabled(false);
  }, []);
  const clearChallenge = useCallback(() => {
    setChallenge(null);
    setError(null);
    setStatus('signed-out');
  }, []);

  const register = useCallback(async (input: RegistrationInput) => {
    setError(null);
    await requestRegistration(input);
  }, []);

  const resetPassword = useCallback(async (newPassword: string) => {
    if (Platform.OS !== 'web' && !tokens) throw new Error('Your session expired. Please sign in again.');
    await requestPasswordReset(tokens?.accessToken, newPassword);
    const session = await getCurrentSession(tokens?.accessToken);
    setAccessTokenExpiresAt(session.accessTokenExpiresAt || null);
    setUser(session.user);
  }, [tokens]);

  const logout = useCallback(async () => {
    const currentTokens = tokens;
    if (Platform.OS !== 'web') {
      await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
    }
    updateTokens(null);
    setAccessTokenExpiresAt(null);
    setUser(null);
    setChallenge(null);
    setRecoveryCodes(null);
    setError(null);
    setStatus('signed-out');

    if (currentTokens || Platform.OS === 'web') {
      try {
        await requestLogout(
          currentTokens?.accessToken,
          currentTokens?.refreshToken,
          Platform.OS !== 'web',
        );
      } catch (logoutError) {
        throw new Error(`You are signed out on this device, but server-side session revocation was not confirmed: ${errorMessage(logoutError)}`);
      }
    }
  }, [tokens, updateTokens]);

  const withAccessToken = useCallback(async <T,>(
    operation: (accessToken: string | undefined) => Promise<T>,
  ): Promise<T> => {
    if (Platform.OS === 'web') {
      try {
        return await operation(undefined);
      } catch (requestError) {
        if (!(requestError instanceof ApiError) || requestError.status !== 401) {
          throw requestError;
        }
      }
      const latestTokens = tokensRef.current;
      if (latestTokens && latestTokens.accessToken !== tokens?.accessToken) {
        return operation(latestTokens.accessToken);
      }

      try {
        const refreshed = await refreshSessionOnce(undefined, false);
        setAccessTokenExpiresAt(refreshed.accessTokenExpiresAt || null);
        setUser(refreshed);
      } catch (refreshError) {
        if (isUnauthorized(refreshError)) {
          setUser(null);
          setAccessTokenExpiresAt(null);
          setChallenge(null);
          setRecoveryCodes(null);
          setStatus('signed-out');
          throw new Error('Your session expired. Please sign in again.');
        }
        throw refreshError;
      }
      return operation(undefined);
    }

    if (!tokens) throw new Error('Your session expired. Please sign in again.');

    try {
      return await operation(tokens.accessToken);
    } catch (requestError) {
      if (!(requestError instanceof ApiError) || requestError.status !== 401) {
        throw requestError;
      }
    }

    let refreshed: AuthSessionResponse;
    try {
      refreshed = await refreshSessionOnce(tokens.refreshToken);
    } catch (refreshError) {
      if (isUnauthorized(refreshError)) {
        await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
        updateTokens(null);
        setAccessTokenExpiresAt(null);
        setUser(null);
        setChallenge(null);
        setRecoveryCodes(null);
        setStatus('signed-out');
        throw new Error('Your session expired. Please sign in again.');
      }
      throw refreshError;
    }

    const nextTokens = requireAuthTokens(refreshed);
    const storedSession = await SecureStore.getItemAsync(SESSION_STORAGE_KEY);
    if (refreshed.persistentLogin === true) {
      if (storedSession) await saveNativeTokens(nextTokens);
    } else if (storedSession) {
      await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
    }
    updateTokens(nextTokens);
    setAccessTokenExpiresAt(refreshed.accessTokenExpiresAt || null);
    setUser(refreshed);
    return operation(nextTokens.accessToken);
  }, [tokens, refreshSessionOnce, updateTokens]);

  const logoutEverywhere = useCallback(async () => {
    if (!tokens) throw new Error('Your session expired. Please sign in again.');
    await withAccessToken(async accessToken => {
      if (!accessToken) throw new Error('Your session expired. Please sign in again.');
      await requestLogoutAllDevices(accessToken);
    });
    await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
    updateTokens(null);
    setAccessTokenExpiresAt(null);
    setUser(null);
    setChallenge(null);
    setRecoveryCodes(null);
    setError(null);
    setStatus('signed-out');
  }, [tokens, withAccessToken, updateTokens]);

  const refreshCurrentUser = useCallback(async () => {
    const current = await withAccessToken(accessToken => getCurrentSession(accessToken));
    setUser(current.user);
    setAccessTokenExpiresAt(current.accessTokenExpiresAt || null);
  }, [withAccessToken]);

  useEffect(() => {
    if (Platform.OS === 'web' || status !== 'signed-in' || !tokens) return;
    let refreshing = false;
    const refreshWhenNeeded = async () => {
      if (refreshing || AppState.currentState !== 'active') return;
      const expiresAt = Date.parse(accessTokenExpiresAt || '');
      if (Number.isFinite(expiresAt) && expiresAt - Date.now() > 5 * 60 * 1000) return;
      refreshing = true;
      try {
        const refreshed = await refreshSessionOnce(tokens.refreshToken);
        const nextTokens = requireAuthTokens(refreshed);
        const storedSession = await SecureStore.getItemAsync(SESSION_STORAGE_KEY);
        if (refreshed.persistentLogin === true && storedSession) {
          await saveNativeTokens(nextTokens);
        } else if (storedSession) {
          await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
        }
        updateTokens(nextTokens);
        setAccessTokenExpiresAt(refreshed.accessTokenExpiresAt || null);
        setUser(refreshed);
        setError(null);
      } catch (refreshError) {
        if (isUnauthorized(refreshError)) {
          await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY);
          updateTokens(null);
          setAccessTokenExpiresAt(null);
          setUser(null);
          setStatus('signed-out');
        } else {
          setError(errorMessage(refreshError));
        }
      } finally {
        refreshing = false;
      }
    };
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void refreshWhenNeeded();
    });
    const timer = setInterval(() => void refreshWhenNeeded(), 60 * 1000);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [status, tokens, accessTokenExpiresAt, refreshSessionOnce, updateTokens]);

  const value = useMemo<AuthContextValue>(() => ({
    status,
    user,
    biometricsEnabled,
    withAccessToken,
    enableBiometricUnlock,
    disableBiometricUnlock,
    logoutEverywhere,
    refreshCurrentUser,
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
    biometricsEnabled,
    withAccessToken,
    enableBiometricUnlock,
    disableBiometricUnlock,
    logoutEverywhere,
    refreshCurrentUser,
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

function isMfaChallenge(result: MfaChallenge | AuthSessionResponse): result is MfaChallenge {
  return 'requiresMfa' in result && result.requiresMfa === true;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.';
}

function requireAuthTokens(session: AuthSessionResponse): AuthTokens {
  if (!session.accessToken || !session.refreshToken) {
    throw new Error('The API did not return the required native session tokens.');
  }
  return { accessToken: session.accessToken, refreshToken: session.refreshToken };
}

async function getDeviceContext(): Promise<DeviceContext> {
  let deviceId = await SecureStore.getItemAsync(DEVICE_ID_STORAGE_KEY);
  if (!deviceId) {
    deviceId = `cet-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
    await SecureStore.setItemAsync(DEVICE_ID_STORAGE_KEY, deviceId);
  }
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  return {
    deviceId,
    deviceName: platform === 'ios' ? 'CETNova on iPhone or iPad' : 'CETNova on Android',
    platform,
  };
}

async function saveNativeTokens(tokens: AuthTokens): Promise<void> {
  await SecureStore.setItemAsync(SESSION_STORAGE_KEY, JSON.stringify(tokens), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

async function saveNativeTokensOrRevoke(tokens: AuthTokens): Promise<void> {
  try {
    await saveNativeTokens(tokens);
  } catch (storageError) {
    let revokeError: unknown = null;
    try {
      await requestLogout(tokens.accessToken, tokens.refreshToken);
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
