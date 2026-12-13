import { router } from 'expo-router';
import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { AuthButton, AuthCard, AuthError, AuthField, AuthLayout, AuthLink, AuthNotice, AuthSectionTitle } from '@/components/AuthComponents';
import { useAuth } from '@/components/AuthProvider';
import { useAppTheme } from '@/components/ThemeProvider';
import { AppPalette, spacing } from '@/constants/theme';

export default function MfaScreen() {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const {
    status,
    challenge,
    recoveryCodes,
    verifyMfa,
    clearRecoveryCodes,
    clearChallenge,
  } = useAuth();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (status === 'signed-in' && recoveryCodes?.length) {
    return (
      <AuthLayout title="Save your recovery codes" description="These one-time codes can help you sign in if you lose access to your authenticator.">
        <AuthNotice
          icon="shield-check-outline"
          message="Store these codes somewhere private and safe. They are shown only once and cannot be recovered in the app."
        />
        <AuthCard>
          <View style={styles.codeList}>
            {recoveryCodes.map(value => (
              <Text key={value} selectable style={styles.recoveryCode}>{value}</Text>
            ))}
          </View>
        </AuthCard>
        <AuthButton
          label="I've saved my codes"
          onPress={() => {
            clearRecoveryCodes();
            router.replace('/(tabs)');
          }}
        />
      </AuthLayout>
    );
  }

  if (!challenge) return null;

  const submit = async () => {
    if (!code.trim()) {
      setError('Enter your authenticator code or a recovery code.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await verifyMfa(code.trim());
    } catch (verificationError) {
      setError(verificationError instanceof Error ? verificationError.message : 'Unable to verify your code.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title={challenge.setupRequired ? 'Set up your authenticator' : 'Verify your sign-in'}
      description={challenge.setupRequired
        ? 'Add CETNova to an authenticator app, then enter the code it generates.'
        : 'Enter the current code from your authenticator app, or use a saved recovery code.'}
      icon="shield-lock-outline"
    >
      {challenge.setupRequired && challenge.qrCodeDataUrl ? (
        <AuthCard>
          <AuthSectionTitle>Scan this QR code</AuthSectionTitle>
          <Image
            accessibilityLabel="Authenticator setup QR code"
            source={{ uri: challenge.qrCodeDataUrl }}
            resizeMode="contain"
            style={styles.qrCode}
          />
          {challenge.manualSecret ? (
            <Text selectable style={styles.manualSecret}>Setup key: {challenge.manualSecret}</Text>
          ) : null}
        </AuthCard>
      ) : null}

      <AuthError message={error} />
      <AuthField
        label={challenge.setupRequired ? '6-digit authenticator code' : 'Authenticator or recovery code'}
        value={code}
        onChangeText={setCode}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="one-time-code"
        keyboardType="default"
        maxLength={64}
        returnKeyType="done"
        onSubmitEditing={() => void submit()}
      />
      <AuthButton label="Verify and continue" onPress={() => void submit()} loading={loading} />
      <AuthLink
        label="Cancel and return to sign in"
        onPress={() => {
          clearChallenge();
          router.replace('./login');
        }}
      />
    </AuthLayout>
  );
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  qrCode: { width: 220, height: 220, alignSelf: 'center', marginVertical: spacing.sm },
  manualSecret: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 1.1,
    textAlign: 'center',
    padding: spacing.md,
    borderRadius: 12,
    backgroundColor: colors.background,
  },
  codeList: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.sm },
  recoveryCode: {
    minWidth: 100,
    color: colors.text,
    backgroundColor: colors.background,
    borderRadius: 10,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 1,
    textAlign: 'center',
  },
});
