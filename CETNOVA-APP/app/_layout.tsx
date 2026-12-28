import { router, Stack, useSegments } from 'expo-router';
import { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';

import { AppUpdateProvider, useAppUpdates } from '@/components/AppUpdateProvider';
import { AppUpdateScreen } from '@/components/AppUpdateScreen';
import { AuthProvider, useAuth } from '@/components/AuthProvider';
import { SessionRestoreScreen } from '@/components/SessionRestoreScreen';
import { ThemeProvider, useAppTheme } from '@/components/ThemeProvider';

export { ErrorBoundary } from 'expo-router';

const SPLASH_SCREEN_MINIMUM_DURATION_MS = 1500;

export default function RootLayout() {
  return (
    <ThemeProvider>
      <AppUpdateProvider>
        <AuthProvider>
          <AppNavigation />
        </AuthProvider>
      </AppUpdateProvider>
    </ThemeProvider>
  );
}

function AppNavigation() {
  const { colors, colorScheme } = useAppTheme();
  const { mandatoryRelease } = useAppUpdates();
  const { status, user, challenge, recoveryCodes, error, retryRestore } = useAuth();
  const segments = useSegments();
  const firstSegment = String(segments[0] ?? '');
  const [splashAnimationElapsed, setSplashAnimationElapsed] = useState(false);

  useEffect(() => {
    const timeout = setTimeout(
      () => setSplashAnimationElapsed(true),
      SPLASH_SCREEN_MINIMUM_DURATION_MS,
    );
    return () => clearTimeout(timeout);
  }, []);

  useEffect(() => {
    if (mandatoryRelease && firstSegment !== 'exam') return;
    if (!splashAnimationElapsed) return;

    if (status === 'authenticating') {
      if (firstSegment !== 'login') router.replace('/login');
      return;
    }

    if (status === 'mfa-required') {
      if (challenge && firstSegment !== 'mfa') router.replace('/mfa');
      return;
    }

    if (status === 'signed-in') {
      const showingRecoveryCodes = firstSegment === 'mfa' && Boolean(recoveryCodes?.length);
      if (user?.mustResetPassword && firstSegment !== 'reset-password' && !showingRecoveryCodes) {
        router.replace('/reset-password');
      } else if (!user?.mustResetPassword && firstSegment === 'reset-password') {
        router.replace('/(tabs)');
      } else if (
        firstSegment !== '(tabs)'
        && firstSegment !== 'exam'
        && firstSegment !== 'updates'
        && !showingRecoveryCodes
        && firstSegment !== 'reset-password'
      ) {
        router.replace('/(tabs)');
      }
      return;
    }

    if (status === 'signed-out') {
      const publicRoutes = new Set(['login', 'register', 'mfa']);
      if (
        !firstSegment
        || !publicRoutes.has(firstSegment)
        || (firstSegment === 'mfa' && !challenge)
      ) {
        router.replace('/login');
      }
    }
  }, [status, firstSegment, challenge, recoveryCodes, user, splashAnimationElapsed, mandatoryRelease]);

  if (mandatoryRelease && firstSegment !== 'exam') {
    return <AppUpdateScreen forcedRelease={mandatoryRelease} />;
  }

  if (status === 'loading' || status === 'restore-error' || !splashAnimationElapsed) {
    return (
      <SessionRestoreScreen
        loading={status !== 'restore-error'}
        error={error}
        onRetry={() => void retryRestore()}
      />
    );
  }

  return (
    <>
      <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="login" />
        <Stack.Screen name="register" />
        <Stack.Screen name="mfa" />
        <Stack.Screen name="reset-password" />
        <Stack.Screen name="updates" options={{ headerShown: false }} />
        <Stack.Screen name="exam/[assignmentId]" options={{ headerShown: false }} />
        <Stack.Screen name="+not-found" options={{ headerShown: true, title: 'Not found' }} />
      </Stack>
    </>
  );
}
