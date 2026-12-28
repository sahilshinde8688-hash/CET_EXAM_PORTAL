import LottieView from 'lottie-react-native';
import { StyleSheet, Text, View } from 'react-native';

import { AuthButton, AuthError, AuthLayout } from '@/components/AuthComponents';
import { AppPalette, spacing } from '@/constants/theme';
import { useAppTheme } from '@/components/ThemeProvider';

export function SessionRestoreScreen({ loading, error, onRetry }: {
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  return (
    <AuthLayout
      title={loading ? 'Checking your session' : 'Can’t reach CETNova'}
      description={loading
        ? 'Restoring your secure sign-in.'
        : 'Your saved session is still on this device. Reconnect and retry to continue.'}
    >
      {loading ? (
        <View style={styles.loading}>
          <LottieView
            source={require('../assets/animations/cetnova-animation.json')}
            autoPlay
            loop
            style={styles.animation}
          />
          <Text style={styles.loadingText}>Verifying with CETNova</Text>
        </View>
      ) : (
        <>
          <AuthError message={error} />
          <AuthButton label="Try again" onPress={onRetry} />
        </>
      )}
    </AuthLayout>
  );
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  loading: { alignItems: 'center', padding: spacing.xl },
  animation: { width: 260, height: 146 },
  loadingText: { color: colors.muted, fontSize: 13, marginTop: spacing.md },
});
