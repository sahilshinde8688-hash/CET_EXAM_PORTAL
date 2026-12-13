import { Link, Stack } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/components/ThemeProvider';
import { AppPalette, spacing } from '@/constants/theme';

export default function NotFoundScreen() {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: 'Not found', headerShown: true }} />
      <Text style={styles.title}>This screen is not available.</Text>
      <Link href="/" style={styles.link}>
        Return to CETNova
      </Link>
    </View>
  );
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    backgroundColor: colors.background,
  },
  title: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
  },
  link: {
    color: colors.accent,
    fontSize: 15,
    fontWeight: '700',
    marginTop: spacing.lg,
  },
});
