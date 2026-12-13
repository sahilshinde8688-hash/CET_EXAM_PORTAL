import { Redirect, Stack, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { AuthProvider, useAuth } from '@/components/AuthProvider';
import { SessionRestoreScreen } from '@/components/SessionRestoreScreen';
import { ThemeProvider, useAppTheme } from '@/components/ThemeProvider';

export { ErrorBoundary } from 'expo-router';

export default function RootLayout() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <AppNavigation />
      </AuthProvider>
    </ThemeProvider>
  );
}

function AppNavigation() {
  const { colors, colorScheme } = useAppTheme();
  const { status, user, challenge, recoveryCodes, error, retryRestore } = useAuth();
  const segments = useSegments();
  const firstSegment = String(segments[0] ?? '');

  if (status === 'loading' || status === 'restore-error') {
    return (
      <SessionRestoreScreen
        loading={status === 'loading'}
        error={error}
        onRetry={() => void retryRestore()}
      />
    );
  }

  if (status === 'signed-in') {
    const showingRecoveryCodes = firstSegment === 'mfa' && Boolean(recoveryCodes?.length);
    if (user?.mustResetPassword && firstSegment !== 'reset-password' && !showingRecoveryCodes) {
      return <Redirect href="./reset-password" />;
    }
    if (!user?.mustResetPassword && firstSegment === 'reset-password') {
      return <Redirect href="/(tabs)" />;
    }
    if (firstSegment !== '(tabs)' && !showingRecoveryCodes && firstSegment !== 'reset-password') {
      return <Redirect href="/(tabs)" />;
    }
  } else {
    const publicRoutes = new Set(['login', 'register', 'mfa']);
    if (!firstSegment || !publicRoutes.has(firstSegment)) {
      return <Redirect href="./login" />;
    }
    if (firstSegment === 'mfa' && !challenge) {
      return <Redirect href="./login" />;
    }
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
        <Stack.Screen name="+not-found" options={{ headerShown: true, title: 'Not found' }} />
      </Stack>
    </>
  );
}
