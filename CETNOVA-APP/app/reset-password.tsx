import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { AuthButton, AuthError, AuthField, AuthLayout, AuthNotice } from '@/components/AuthComponents';
import { useAuth } from '@/components/AuthProvider';
import { useAppTheme } from '@/components/ThemeProvider';
import { AppPalette, spacing } from '@/constants/theme';

export default function ResetPasswordScreen() {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const { resetPassword } = useAuth();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (
      Array.from(password).length < 8
      || new TextEncoder().encode(password).length > 72
      || !/[a-z]/.test(password)
      || !/[A-Z]/.test(password)
      || !/\d/.test(password)
      || !/[^A-Za-z0-9\s]/.test(password)
    ) {
      setError('Use at least 8 characters, including uppercase and lowercase letters, a number, and a symbol (maximum 72 UTF-8 bytes).');
      return;
    }
    if (password !== confirmation) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      await resetPassword(password);
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : 'Unable to update your password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout title="Set a new password" description="Your account requires a password change before you can continue.">
      <AuthNotice icon="lock-reset" message="Use at least 8 characters, including uppercase and lowercase letters, a number, and a symbol (maximum 72 UTF-8 bytes). Your new password is sent only to the existing CETNova API over HTTPS." />
      <AuthError message={error} />
      <AuthField
        label="New password"
        value={password}
        onChangeText={setPassword}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        secureTextEntry
      />
      <AuthField
        label="Confirm new password"
        value={confirmation}
        onChangeText={setConfirmation}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        secureTextEntry
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
      />
      <Text style={styles.helper}>You will be signed in to your CETNova account after the API confirms the change.</Text>
      <AuthButton
        label="Update password"
        onPress={() => void submit()}
        loading={loading}
        disabled={!password || !confirmation}
      />
    </AuthLayout>
  );
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  helper: { color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: spacing.sm },
});
