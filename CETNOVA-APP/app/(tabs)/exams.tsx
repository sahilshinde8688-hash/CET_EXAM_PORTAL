import { MaterialCommunityIcons } from '@expo/vector-icons';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyState } from '@/components/EmptyState';
import { useAppTheme } from '@/components/ThemeProvider';
import { AppPalette, spacing } from '@/constants/theme';

export default function ExaminationsScreen() {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>YOUR STUDY PLAN</Text>
        <Text style={styles.title}>Examinations</Text>
        <Text style={styles.description}>
          Assigned CETNova examinations will be available here.
        </Text>
        <EmptyState
          colors={colors}
          icon="clipboard-text-clock-outline"
          title="Your exams will appear here"
          message="Connect your CETNova account in a later stage to see upcoming and completed examinations."
        />
        <View style={styles.footnote}>
          <MaterialCommunityIcons name="shield-check-outline" size={18} color={colors.success} />
          <Text style={styles.footnoteText}>
            Exam schedules and attempt rules will always come from CETNova.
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
  },
  description: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
    marginTop: spacing.sm,
  },
  footnote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  footnoteText: {
    flex: 1,
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
});
