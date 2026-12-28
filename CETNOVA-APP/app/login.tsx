import { useState } from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';

import { AuthButton, AuthCard, AuthError, AuthField, AuthLayout, AuthLink, AuthNotice } from '@/components/AuthComponents';
import { useAuth } from '@/components/AuthProvider';
import { useAppTheme } from '@/components/ThemeProvider';
import { AppPalette, spacing } from '@/constants/theme';

export default function LoginScreen() {
  const { colors, colorScheme, setPreference } = useAppTheme();
  const styles = createStyles(colors);
  const { beginLogin } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showRecoveryHelp, setShowRecoveryHelp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      await beginLogin(identifier.trim(), password, rememberMe);
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : 'Unable to sign in. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Welcome back"
      description="Sign in to your CETNova student account."
      showAppLogo
      headerAction={(
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Switch to ${colorScheme === 'dark' ? 'light' : 'dark'} mode`}
          onPress={() => setPreference(colorScheme === 'dark' ? 'light' : 'dark')}
          style={styles.themeToggle}
        >
          <MaterialCommunityIcons
            name={colorScheme === 'dark' ? 'white-balance-sunny' : 'moon-waning-crescent'}
            size={21}
            color={colors.text}
          />
        </Pressable>
      )}
    >
      <AuthError message={error} />
      <AuthField
        label="Email or student ID"
        value={identifier}
        onChangeText={setIdentifier}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        keyboardType="email-address"
        returnKeyType="next"
      />
      <AuthField
        label="Password"
        value={password}
        onChangeText={setPassword}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="current-password"
        secureTextEntry
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
      />

      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: rememberMe }}
        onPress={() => setRememberMe(value => !value)}
        style={styles.rememberRow}
      >
        <View style={[styles.checkbox, rememberMe && styles.checkboxSelected]}>
          {rememberMe ? <Text style={styles.checkmark}>✓</Text> : null}
        </View>
        <Text style={styles.rememberText}>Keep me signed in on this device</Text>
      </Pressable>

      <AuthButton
        label="Continue"
        onPress={() => void submit()}
        loading={loading}
        disabled={!identifier.trim() || !password}
      />

      <AuthLink
        label={showRecoveryHelp ? 'Hide password help' : 'Forgot password?'}
        onPress={() => setShowRecoveryHelp(value => !value)}
      />
      {showRecoveryHelp ? (
        <AuthCard>
          <Text style={styles.recoveryTitle}>Recover your CET credentials</Text>
          <Text style={styles.recoveryText}>
            Check your email for “CET Nova Credentials”. If you need help, contact the Byculla, Worli, or Prabhadevi desk with your provisional student roll number. The app does not offer a separate password-reset service.
          </Text>
        </AuthCard>
      ) : null}

      <AuthNotice message={Platform.OS === 'web'
        ? 'Sign-in uses a secure browser session. Your authentication tokens are not stored in browser storage.'
        : 'After your password is verified, CETNova will ask for your authenticator code.'} />
      <AuthLink label="New to CETNova? Request an account" onPress={() => router.push('./register')} />
    </AuthLayout>
  );
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  themeToggle: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 21,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  rememberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 40,
    marginBottom: spacing.sm,
  },
  checkbox: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  checkboxSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
  checkmark: { color: colors.onAccent, fontSize: 13, fontWeight: '900' },
  rememberText: { color: colors.muted, fontSize: 12 },
  recoveryTitle: { color: colors.text, fontSize: 14, fontWeight: '800', marginBottom: spacing.xs },
  recoveryText: { color: colors.muted, fontSize: 12, lineHeight: 19 },
});
