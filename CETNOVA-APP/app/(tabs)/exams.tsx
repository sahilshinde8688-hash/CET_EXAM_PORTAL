import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAppTheme } from '@/components/ThemeProvider';
import { useAuth } from '@/components/AuthProvider';
import { AppPalette, spacing } from '@/constants/theme';
import { getAssignedExams } from '@/services/apiClient';
import type { AssignedExam } from '@/services/apiClient';

const REFRESH_INTERVAL_MS = 15_000;

function formatDate(value: string, timeZone = 'Asia/Kolkata'): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Schedule unavailable';
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  });
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Could not load your assigned exams.';
}

export default function ExaminationsScreen() {
  const { colors } = useAppTheme();
  const { withAccessToken } = useAuth();
  const router = useRouter();
  const styles = createStyles(colors);
  const [assignments, setAssignments] = useState<AssignedExam[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const loadAssignments = useCallback(async (showSpinner = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (showSpinner) setLoading(true);
    try {
      const nextAssignments = await withAccessToken(getAssignedExams);
      setAssignments(nextAssignments);
      setError(null);
    } catch (loadError) {
      setError(getErrorMessage(loadError));
    } finally {
      inFlight.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, [withAccessToken]);

  useFocusEffect(useCallback(() => {
    void loadAssignments(true);
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') void loadAssignments();
    }, REFRESH_INTERVAL_MS);
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void loadAssignments();
    });

    return () => {
      clearInterval(interval);
      appStateSubscription.remove();
    };
  }, [loadAssignments]));

  const openExam = (assignment: AssignedExam) => {
    const resume = assignment.status === 'In Progress';
    Alert.alert(
      resume ? 'Resume exam?' : 'Start exam?',
      resume
        ? `Continue ${assignment.mockTestName}? Your saved answers will be restored.`
        : `Starting ${assignment.mockTestName} will begin your timed attempt.`,
      [
        { text: 'Not now', style: 'cancel' },
        {
          text: resume ? 'Resume' : 'Start',
          onPress: () => router.push({
            pathname: '/exam/[assignmentId]',
            params: { assignmentId: assignment._id },
          }),
        },
      ],
    );
  };

  const refresh = () => {
    setRefreshing(true);
    void loadAssignments();
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        )}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={styles.headingCopy}>
            <Text style={styles.eyebrow}>YOUR STUDY PLAN</Text>
            <Text style={styles.title}>Examinations</Text>
            <Text style={styles.description}>
              Exams assigned to your account appear here automatically.
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh assigned exams"
            onPress={refresh}
            style={({ pressed }) => [styles.refreshButton, pressed && styles.pressed]}
          >
            <MaterialCommunityIcons name="refresh" size={21} color={colors.accent} />
          </Pressable>
        </View>

        <View style={styles.liveNotice}>
          <View style={styles.liveDot} />
          <Text style={styles.liveText}>Checking for new assignments every 15 seconds</Text>
        </View>

        {error && (
          <View style={styles.errorCard} accessibilityRole="alert">
            <MaterialCommunityIcons name="alert-circle-outline" size={21} color={colors.accent} />
            <Text style={styles.errorText}>{error}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void loadAssignments(true)}
              style={styles.retryButton}
            >
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        )}

        {loading ? (
          <View style={styles.loading}>
            <ActivityIndicator size="large" color={colors.accent} />
            <Text style={styles.loadingText}>Loading assigned exams…</Text>
          </View>
        ) : assignments.length === 0 && !error ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIcon}>
              <MaterialCommunityIcons name="clipboard-text-clock-outline" size={31} color={colors.accent} />
            </View>
            <Text style={styles.emptyTitle}>No exams assigned yet</Text>
            <Text style={styles.emptyMessage}>
              When your admin assigns an exam to your account, it will appear here.
            </Text>
          </View>
        ) : (
          <View style={styles.assignmentList}>
            {assignments.map((assignment) => {
              const isUpcoming = assignment.status === 'Upcoming';
              const canResume = assignment.status === 'In Progress' && assignment.allowResume;
              const canStart = assignment.status === 'Available' || canResume;
              const statusColor = assignment.status === 'Available' || canResume
                ? colors.success
                : colors.muted;
              const remaining = assignment.attemptsRemaining === null
                ? 'Unlimited attempts'
                : `${assignment.attemptsRemaining ?? 0} attempt${assignment.attemptsRemaining === 1 ? '' : 's'} remaining`;
              const actionLabel = canResume
                ? 'Resume exam'
                : assignment.status === 'Available'
                  ? 'Start exam'
                  : isUpcoming
                    ? `Starts ${formatDate(assignment.startDateTime, assignment.timeZone)}`
                    : assignment.status === 'In Progress'
                      ? 'Resume unavailable'
                      : assignment.status === 'Submitted'
                        ? 'Attempts completed'
                        : 'Exam unavailable';

              return (
                <View key={assignment._id} style={styles.assignmentCard}>
                  <View style={styles.cardTop}>
                    <View style={styles.examIcon}>
                      <MaterialCommunityIcons name="clipboard-text-outline" size={22} color={colors.accent} />
                    </View>
                    <View style={styles.cardTitleWrap}>
                      <Text style={styles.examTitle}>{assignment.mockTestName}</Text>
                      <Text style={styles.subject}>
                        {assignment.subject || assignment.examType || 'CET examination'}
                      </Text>
                    </View>
                    <View style={[styles.statusPill, { borderColor: statusColor }]}>
                      <Text style={[styles.statusText, { color: statusColor }]}>{assignment.status}</Text>
                    </View>
                  </View>

                  <View style={styles.metrics}>
                    <Metric colors={colors} icon="clock-outline" value={`${assignment.duration} min`} />
                    <Metric colors={colors} icon="format-list-numbered" value={`${assignment.questionCount ?? 0} questions`} />
                    <Metric colors={colors} icon="star-outline" value={`${assignment.totalMarks ?? 0} marks`} />
                  </View>

                  <View style={styles.schedule}>
                    <MaterialCommunityIcons name="calendar-range-outline" size={17} color={colors.muted} />
                    <Text style={styles.scheduleText}>
                      Closes {formatDate(assignment.endDateTime, assignment.timeZone)}
                    </Text>
                  </View>
                  <Text style={styles.attempts}>{remaining}</Text>

                  <Pressable
                    accessibilityRole="button"
                    disabled={!canStart}
                    onPress={() => openExam(assignment)}
                    style={({ pressed }) => [
                      styles.examAction,
                      !canStart && styles.examActionDisabled,
                      pressed && canStart && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.examActionText, !canStart && styles.examActionTextDisabled]}>
                      {actionLabel}
                    </Text>
                    {canStart && (
                      <MaterialCommunityIcons name="arrow-right" size={19} color={colors.onAccent} />
                    )}
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}

        <View style={styles.footnote}>
          <MaterialCommunityIcons name="shield-check-outline" size={18} color={colors.success} />
          <Text style={styles.footnoteText}>
            Exam timing, questions, attempts and scoring are controlled by CETNova.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Metric({
  colors,
  icon,
  value,
}: {
  colors: AppPalette;
  icon: 'clock-outline' | 'format-list-numbered' | 'star-outline';
  value: string;
}) {
  return (
    <View style={metricStyles.metric}>
      <MaterialCommunityIcons name={icon} size={16} color={colors.muted} />
      <Text style={[metricStyles.value, { color: colors.muted }]}>{value}</Text>
    </View>
  );
}

const metricStyles = StyleSheet.create({
  metric: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  value: { fontSize: 11, fontWeight: '600' },
});

const createStyles = (colors: AppPalette) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: {
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
    padding: spacing.lg,
    paddingTop: spacing.xl,
    paddingBottom: spacing.xxl,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  headingCopy: { flex: 1 },
  eyebrow: { color: colors.accent, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: colors.text, fontSize: 29, fontWeight: '800', marginTop: spacing.xs },
  description: { color: colors.muted, fontSize: 14, lineHeight: 21, marginTop: spacing.sm },
  refreshButton: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  liveNotice: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: spacing.lg },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.success },
  liveText: { color: colors.muted, fontSize: 12 },
  loading: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xxl },
  loadingText: { color: colors.muted, fontSize: 13 },
  assignmentList: { gap: spacing.md, marginTop: spacing.lg },
  assignmentCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 20,
    padding: spacing.md,
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  examIcon: {
    width: 43,
    height: 43,
    borderRadius: 14,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitleWrap: { flex: 1, gap: 3 },
  examTitle: { color: colors.text, fontSize: 15, fontWeight: '800' },
  subject: { color: colors.muted, fontSize: 12 },
  statusPill: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5 },
  statusText: { fontSize: 10, fontWeight: '700' },
  metrics: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing.md,
    rowGap: spacing.sm,
    marginTop: spacing.lg,
  },
  schedule: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.md },
  scheduleText: { color: colors.muted, fontSize: 12 },
  attempts: { color: colors.muted, fontSize: 11, marginTop: spacing.sm },
  examAction: {
    minHeight: 46,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: 13,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  examActionDisabled: { backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
  examActionText: { color: colors.onAccent, fontSize: 13, fontWeight: '800' },
  examActionTextDisabled: { color: colors.muted },
  emptyCard: {
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 22,
    marginTop: spacing.xl,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xxl,
  },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: 22,
    marginBottom: spacing.lg,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { color: colors.text, fontSize: 17, fontWeight: '800', textAlign: 'center' },
  emptyMessage: { color: colors.muted, fontSize: 13, lineHeight: 20, marginTop: spacing.sm, textAlign: 'center' },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 14,
    backgroundColor: colors.accentSoft,
  },
  errorText: { flex: 1, color: colors.text, fontSize: 12, lineHeight: 18 },
  retryButton: { padding: 5 },
  retryText: { color: colors.accent, fontSize: 12, fontWeight: '800' },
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
  footnoteText: { flex: 1, color: colors.muted, fontSize: 12, lineHeight: 18 },
  pressed: { opacity: 0.78, transform: [{ scale: 0.99 }] },
});
