import { router, Stack, useSegments } from 'expo-router';
import { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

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
  const { mandatoryRelease, optionalRelease, dismissOptionalUpdate } = useAppUpdates();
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

  const optionalUpdatePopup = optionalRelease && firstSegment !== 'updates' && firstSegment !== 'exam' ? (
    <Modal visible transparent animationType="fade" onRequestClose={() => void dismissOptionalUpdate()}>
      <View style={optionalStyles.backdrop}>
        <View style={optionalStyles.card}>
          <View style={optionalStyles.icon}>
            <Text style={optionalStyles.iconText}>↑</Text>
          </View>
          <Text style={optionalStyles.eyebrow}>NEW VERSION AVAILABLE</Text>
          <Text style={optionalStyles.title}>CETNova {optionalRelease.version} is here</Text>
          <Text style={optionalStyles.description}>
            A newer version is available with improvements and security fixes.
          </Text>
          <View style={optionalStyles.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => void dismissOptionalUpdate()}
              style={[optionalStyles.button, optionalStyles.buttonSecondary]}
            >
              <Text style={[optionalStyles.buttonText, optionalStyles.buttonTextSecondary]}>Not now</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                router.push('/updates');
              }}
              style={[optionalStyles.button, optionalStyles.buttonPrimary]}
            >
              <Text style={[optionalStyles.buttonText, optionalStyles.buttonTextPrimary]}>Update</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  ) : null;

  if (status === 'loading' || status === 'restore-error' || !splashAnimationElapsed) {
    return (
      <>
        <SessionRestoreScreen
          loading={status !== 'restore-error'}
          error={error}
          onRetry={() => void retryRestore()}
        />
        {optionalUpdatePopup}
      </>
    );
  }

  return (
    <>
      <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
      {optionalUpdatePopup}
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

const optionalStyles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: 'rgba(15,23,42,.58)',
  },
  card: {
    width: '100%',
    maxWidth: 420,
    alignItems: 'center',
    padding: 24,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
  },
  icon: {
    width: 54,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    borderRadius: 16,
    backgroundColor: '#FFF0EC',
  },
  iconText: { color: '#FF634A', fontSize: 28, fontWeight: '900' },
  eyebrow: { color: '#FF634A', fontSize: 10, fontWeight: '900', letterSpacing: 1.2 },
  title: { marginTop: 8, color: '#171A23', fontSize: 22, fontWeight: '900', textAlign: 'center' },
  description: { marginTop: 9, color: '#687386', fontSize: 14, lineHeight: 21, textAlign: 'center' },
  actions: { width: '100%', flexDirection: 'row', gap: 10, marginTop: 22 },
  button: { height: 44, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  buttonSecondary: { borderWidth: 1, borderColor: '#E6E8ED', backgroundColor: '#FFFFFF' },
  buttonPrimary: { backgroundColor: '#FF634A' },
  buttonText: { fontSize: 13, fontWeight: '800' },
  buttonTextSecondary: { color: '#171A23' },
  buttonTextPrimary: { color: '#FFFFFF' },
});
