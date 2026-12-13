import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthButton } from '@/components/AuthComponents';
import { useAuth } from '@/components/AuthProvider';
import { ChoicePill } from '@/components/ChoicePill';
import { useAppTheme } from '@/components/ThemeProvider';
import { AppPalette, spacing } from '@/constants/theme';

export default function ProfileScreen() {
  const { colors, preference, setPreference } = useAppTheme();
  const { user, logout } = useAuth();
  const styles = createStyles(colors);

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
