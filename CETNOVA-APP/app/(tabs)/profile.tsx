import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Alert, Image, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useCallback, useEffect, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthButton, AuthError, AuthField } from '@/components/AuthComponents';
import { useAuth } from '@/components/AuthProvider';
import { ChoicePill } from '@/components/ChoicePill';
import { useAppTheme } from '@/components/ThemeProvider';
import { AppPalette, spacing } from '@/constants/theme';
import {
  disableAuthenticator,
  getAccountSessions,
  revokeAccountSession,
  startAuthenticatorSetup,
  verifyAuthenticatorSetup,
} from '@/services/apiClient';
import type { AccountSession, AuthenticatorSetup } from '@/services/apiClient';

export default function ProfileScreen() {
  const { colors, preference, setPreference } = useAppTheme();
  const {
    user,
    logout,
    logoutEverywhere,
    withAccessToken,
    biometricsEnabled,
    enableBiometricUnlock,
    disableBiometricUnlock,
    refreshCurrentUser,
  } = useAuth();
  const styles = createStyles(colors);
  const [deviceSessions, setDeviceSessions] = useState<AccountSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [busySessionId, setBusySessionId] = useState<string | null>(null);
  const [biometricsBusy, setBiometricsBusy] = useState(false);
  const [authenticatorSetup, setAuthenticatorSetup] = useState<AuthenticatorSetup | null>(null);
  const [authenticatorPassword, setAuthenticatorPassword] = useState('');
  const [authenticatorCode, setAuthenticatorCode] = useState('');
  const [authenticatorBusy, setAuthenticatorBusy] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [authenticatorError, setAuthenticatorError] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    setSessionError(null);
    try {
      const sessions = await withAccessToken((accessToken) => {
        if (!accessToken) throw new Error('Your session expired. Please sign in again.');
        return getAccountSessions(accessToken);
      });
      setDeviceSessions(sessions.filter(session => session.isActive));
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : 'Unable to load your signed-in devices.');
    } finally {
      setSessionsLoading(false);
    }
  }, [withAccessToken]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const signOut = async () => {
    try {
      await logout();
    } catch (error) {
      Alert.alert(
        'Signed out on this device',
        error instanceof Error ? error.message : 'Server-side session revocation was not confirmed.',
      );
    }
  };

  const signOutDevice = async (device: AccountSession) => {
    if (device.isCurrent) {
      await signOut();
      return;
    }
    setBusySessionId(device.id);
    setSessionError(null);
    try {
      await withAccessToken(accessToken => {
        if (!accessToken) throw new Error('Your session expired. Please sign in again.');
        return revokeAccountSession(accessToken, device.id);
      });
      await loadSessions();
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : 'Unable to sign out that device.');
    } finally {
      setBusySessionId(null);
    }
  };

  const toggleBiometricUnlock = async () => {
    setBiometricsBusy(true);
    try {
      if (biometricsEnabled) await disableBiometricUnlock();
      else await enableBiometricUnlock();
    } catch (error) {
      Alert.alert('Biometric unlock', error instanceof Error ? error.message : 'Unable to update biometric settings.');
    } finally {
      setBiometricsBusy(false);
    }
  };

  const beginAuthenticatorSetup = async () => {
    setAuthenticatorBusy(true);
    setAuthenticatorError(null);
    try {
      const setup = await withAccessToken(accessToken => {
        if (!accessToken) throw new Error('Your session expired. Please sign in again.');
        return startAuthenticatorSetup(accessToken, authenticatorPassword);
      });
      setAuthenticatorSetup(setup);
      setAuthenticatorPassword('');
      setAuthenticatorCode('');
    } catch (error) {
      setAuthenticatorError(error instanceof Error ? error.message : 'Unable to start authenticator setup.');
    } finally {
      setAuthenticatorBusy(false);
    }
  };

  const completeAuthenticatorSetup = async () => {
    if (!authenticatorSetup) return;
    setAuthenticatorBusy(true);
    setAuthenticatorError(null);
    try {
      const codes = await withAccessToken(accessToken => {
        if (!accessToken) throw new Error('Your session expired. Please sign in again.');
        return verifyAuthenticatorSetup(accessToken, authenticatorSetup.challengeToken, authenticatorCode);
      });
      setRecoveryCodes(codes);
      setAuthenticatorSetup(null);
      setAuthenticatorCode('');
      await refreshCurrentUser();
    } catch (error) {
      setAuthenticatorError(error instanceof Error ? error.message : 'Unable to verify the authenticator code.');
    } finally {
      setAuthenticatorBusy(false);
    }
  };

  const removeAuthenticator = async () => {
    setAuthenticatorBusy(true);
    setAuthenticatorError(null);
    try {
      await withAccessToken(accessToken => {
        if (!accessToken) throw new Error('Your session expired. Please sign in again.');
        return disableAuthenticator(accessToken, authenticatorPassword, authenticatorCode);
      });
      setAuthenticatorPassword('');
      setAuthenticatorCode('');
      await refreshCurrentUser();
    } catch (error) {
      setAuthenticatorError(error instanceof Error ? error.message : 'Unable to disable authenticator protection.');
    } finally {
      setAuthenticatorBusy(false);
    }
  };

  const confirmSignOutEverywhere = () => {
    Alert.alert(
      'Sign out all devices?',
      'This will end every active session, including this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign out all',
          style: 'destructive',
          onPress: () => {
            void logoutEverywhere().catch(error => {
              Alert.alert('Unable to sign out all devices', error instanceof Error ? error.message : 'Please try again.');
            });
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>ACCOUNT</Text>
        <Text style={styles.title}>Profile & settings</Text>
        <View style={styles.accountCard}>
          <View style={styles.avatar}>
            <MaterialCommunityIcons name="account-outline" size={28} color={colors.accent} />
          </View>
          <View style={styles.accountCopy}>
            <Text style={styles.accountTitle}>{user?.name ?? 'Your CETNova account'}</Text>
            <Text style={styles.accountDescription}>
              {user?.email ?? 'Student profile from your existing CETNova account'}
              {user?.branch ? `\n${user.branch} learning center` : ''}
              {user?.mhcetId ? `\nStudent ID: ${user.mhcetId}` : ''}
            </Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>Account</Text>
        <AuthButton label="Sign out" onPress={() => void signOut()} secondary />
        {Platform.OS !== 'web' && <AuthButton
          label={biometricsEnabled ? 'Disable biometric unlock' : 'Enable biometric unlock'}
          onPress={() => void toggleBiometricUnlock()}
          loading={biometricsBusy}
          secondary
        />}

        <Text style={styles.sectionTitle}>Authenticator protection</Text>
        <Text style={styles.sectionDescription}>
          {user?.totpEnabled ? 'Authenticator verification is enabled for this account.' : 'Optional for student accounts. Enable it to add a second sign-in factor.'}
        </Text>
        <AuthError message={authenticatorError} />
        {recoveryCodes.length ? (
          <View style={styles.authenticatorCard}>
            <Text style={styles.deviceTitle}>Save these recovery codes now</Text>
            <Text selectable style={styles.manualSecret}>{recoveryCodes.join('\n')}</Text>
            <AuthButton label="I have saved them" onPress={() => setRecoveryCodes([])} secondary />
          </View>
        ) : user?.totpEnabled ? (
          <>
            <AuthField
              label="Current password"
              value={authenticatorPassword}
              onChangeText={setAuthenticatorPassword}
              secureTextEntry
              autoCapitalize="none"
            />
            <AuthField
              label="Authenticator code or recovery code"
              value={authenticatorCode}
              onChangeText={setAuthenticatorCode}
              autoCapitalize="none"
            />
            <AuthButton
              label="Disable authenticator"
              onPress={() => void removeAuthenticator()}
              loading={authenticatorBusy}
              disabled={!authenticatorPassword || !authenticatorCode}
              secondary
            />
          </>
        ) : authenticatorSetup ? (
          <View style={styles.authenticatorCard}>
            <Text style={styles.deviceDescription}>Scan this QR code with an authenticator app, then enter the code it generates.</Text>
            <Image source={{ uri: authenticatorSetup.qrCodeDataUrl }} style={styles.authenticatorQr} />
            <Text style={styles.deviceTitle}>Manual setup key</Text>
            <Text selectable style={styles.manualSecret}>{authenticatorSetup.manualSecret}</Text>
            <AuthField
              label="Authenticator code"
              value={authenticatorCode}
              onChangeText={value => setAuthenticatorCode(value.replace(/\D/g, '').slice(0, 6))}
              keyboardType="number-pad"
              maxLength={6}
            />
            <AuthButton
              label="Verify and enable"
              onPress={() => void completeAuthenticatorSetup()}
              loading={authenticatorBusy}
              disabled={authenticatorCode.length !== 6}
            />
          </View>
        ) : (
          <>
            <AuthField
              label="Current password to enable MFA"
              value={authenticatorPassword}
              onChangeText={setAuthenticatorPassword}
              secureTextEntry
              autoCapitalize="none"
            />
            <AuthButton
              label="Enable authenticator"
              onPress={() => void beginAuthenticatorSetup()}
              loading={authenticatorBusy}
              disabled={!authenticatorPassword}
              secondary
            />
          </>
        )}

        <Text style={styles.sectionTitle}>Signed-in devices</Text>
        <Text style={styles.sectionDescription}>Review and sign out devices connected to your CETNova account.</Text>
        <AuthError message={sessionError} />
        {sessionsLoading
          ? <Text style={styles.sessionHint}>Loading signed-in devices…</Text>
          : deviceSessions.map(device => (
            <View key={device.id} style={styles.deviceCard}>
              <View style={styles.deviceCopy}>
                <Text style={styles.deviceTitle}>{device.deviceName}{device.isCurrent ? ' · This device' : ''}</Text>
                <Text style={styles.deviceDescription}>
                  {device.platform} · {device.operatingSystem} · Last active {new Date(device.lastActivity).toLocaleString()}
                </Text>
              </View>
              <AuthButton
                label={device.isCurrent ? 'Sign out' : 'Revoke'}
                onPress={() => void signOutDevice(device)}
                loading={busySessionId === device.id}
                secondary
              />
            </View>
          ))}
        {!sessionsLoading && !deviceSessions.length && !sessionError && (
          <Text style={styles.sessionHint}>No active devices found.</Text>
        )}
        {deviceSessions.length > 1 && (
          <AuthButton label="Sign out all devices" onPress={confirmSignOutEverywhere} secondary />
        )}

        <Text style={styles.sectionTitle}>Appearance</Text>
        <Text style={styles.sectionDescription}>Choose how CETNova looks on this device.</Text>
        <View style={styles.themeOptions}>
          <ChoicePill
            colors={colors}
            selected={preference === 'light'}
            icon="white-balance-sunny"
            label="Light"
            onPress={() => setPreference('light')}
          />
          <ChoicePill
            colors={colors}
            selected={preference === 'dark'}
            icon="moon-waning-crescent"
            label="Dark"
            onPress={() => setPreference('dark')}
          />
          <ChoicePill
            colors={colors}
            selected={preference === 'system'}
            icon="cellphone-cog"
            label="System"
            onPress={() => setPreference('system')}
          />
        </View>

        <Text style={styles.sectionTitle}>App updates</Text>
        <Text style={styles.sectionDescription}>Check for CETNova features and security updates.</Text>
        <AuthButton
          label="App Updates"
          onPress={() => router.push('../updates')}
          secondary
        />

        <View style={styles.notice}>
          <MaterialCommunityIcons name="information-outline" size={19} color={colors.accent} />
          <Text style={styles.noticeText}>
            Authentication uses your existing CETNova account. Exam and result data will be connected in later stages.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: {
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
    padding: spacing.lg,
    paddingTop: spacing.xl,
  },
  eyebrow: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  title: {
    color: colors.text,
    fontSize: 29,
    fontWeight: '800',
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
  },
  accountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  avatar: {
    width: 54,
    height: 54,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
  },
  accountCopy: { flex: 1, gap: spacing.xs },
  deviceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  deviceCopy: { flex: 1, gap: spacing.xs },
  deviceTitle: { color: colors.text, fontSize: 13, fontWeight: '700' },
  deviceDescription: { color: colors.muted, fontSize: 11, lineHeight: 16 },
  authenticatorCard: {
    gap: spacing.sm,
    padding: spacing.md,
    marginBottom: spacing.sm,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  authenticatorQr: { width: 220, height: 220, alignSelf: 'center', backgroundColor: '#fff' },
  manualSecret: { color: colors.text, fontFamily: 'monospace', fontSize: 12, lineHeight: 20 },
  sessionHint: { color: colors.muted, fontSize: 12, marginBottom: spacing.sm },
  accountTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  accountDescription: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  sectionTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '800',
    marginTop: spacing.xxl,
  },
  sectionDescription: {
    color: colors.muted,
    fontSize: 13,
    marginTop: spacing.xs,
    marginBottom: spacing.md,
  },
  themeOptions: { gap: spacing.sm },
  notice: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'flex-start',
    padding: spacing.md,
    marginTop: spacing.xl,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  noticeText: {
    flex: 1,
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
});
