import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyState } from '@/components/EmptyState';
import { useAuth } from '@/components/AuthProvider';
import { useAppTheme } from '@/components/ThemeProvider';
import { AppPalette, spacing } from '@/constants/theme';
import {
  getMyResults,
  getStudentExamReview,
} from '@/services/apiClient';
import type { StudentExamResult } from '@/services/apiClient';
import {
  createBookletFileName,
  createStudentSolutionsBookletHtml,
} from '@/services/studentSolutionsBooklet';
import { downloadStudentSolutionsBookletPdf } from '@/services/studentSolutionsBookletPdf';

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatDuration(seconds: number): string {
  const minutes = Math.max(0, Math.floor(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return hours ? `${hours}h ${remainingMinutes}m` : `${minutes}m`;
}

function getPercentage(result: StudentExamResult): number {
  return result.totalMarks > 0 ? result.score / result.totalMarks * 100 : 0;
}

function getAverageAccuracy(results: StudentExamResult[]): number {
  const correct = results.reduce((total, result) => total + result.correct, 0);
  const attempted = results.reduce((total, result) => total + result.correct + result.incorrect, 0);
  return attempted > 0 ? correct / attempted * 100 : 0;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Could not load your examination results.';
}

export default function ResultsScreen() {
  const { colors } = useAppTheme();
  const { user, withAccessToken } = useAuth();
  const styles = createStyles(colors);
  const [results, setResults] = useState<StudentExamResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bookletLoadingId, setBookletLoadingId] = useState<string | null>(null);
  const [bookletMessage, setBookletMessage] = useState<{ resultId: string; type: 'success' | 'error'; text: string } | null>(null);
  const inFlight = useRef(false);
  const bookletDownloadInFlight = useRef(false);

  const loadResults = useCallback(async (showSpinner = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (showSpinner) setLoading(true);
    try {
      const nextResults = await withAccessToken(getMyResults);
      setResults(nextResults);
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
    void loadResults(true);
  }, [loadResults]));

  const refresh = () => {
    setRefreshing(true);
    void loadResults();
  };

  const downloadBooklet = async (result: StudentExamResult) => {
    if (bookletDownloadInFlight.current) return;
    bookletDownloadInFlight.current = true;
    setBookletLoadingId(result._id);
    setBookletMessage(null);
    try {
      const review = await withAccessToken(accessToken => getStudentExamReview(result._id, accessToken));
      const html = createStudentSolutionsBookletHtml(review, user);
      const fileName = createBookletFileName(review, user);
      const outcome = await downloadStudentSolutionsBookletPdf(html, fileName);
      setBookletMessage({
        resultId: result._id,
        type: 'success',
        text: outcome === 'print'
          ? 'Print dialog opened. Choose Save as PDF to download the booklet.'
          : 'PDF booklet is ready. Choose a destination in the share menu.',
      });
    } catch (bookletError) {
      setBookletMessage({
        resultId: result._id,
        type: 'error',
        text: getErrorMessage(bookletError),
      });
    } finally {
      bookletDownloadInFlight.current = false;
      setBookletLoadingId(null);
    }
  };

  const validPercentages = results
    .filter(result => result.totalMarks > 0)
    .map(getPercentage);
  const averageScore = validPercentages.length
    ? validPercentages.reduce((total, percentage) => total + percentage, 0) / validPercentages.length
    : 0;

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
          <View>
            <Text style={styles.eyebrow}>YOUR PERFORMANCE</Text>
            <Text style={styles.title}>Results</Text>
            <Text style={styles.description}>
              Scores and performance breakdowns for all results released to your account.
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh examination results"
            onPress={refresh}
            style={({ pressed }) => [styles.refreshButton, pressed && styles.pressed]}
          >
            <MaterialCommunityIcons name="refresh" size={21} color={colors.accent} />
          </Pressable>
        </View>

        {error && (
          <View style={styles.errorCard} accessibilityRole="alert">
            <MaterialCommunityIcons name="alert-circle-outline" size={21} color={colors.accent} />
            <Text style={styles.errorText}>{error}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void loadResults(true)}
              style={styles.retryButton}
            >
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        )}

        {loading ? (
          <View style={styles.loading}>
            <ActivityIndicator size="large" color={colors.accent} />
            <Text style={styles.loadingText}>Loading your results…</Text>
          </View>
        ) : results.length === 0 && !error ? (
          <EmptyState
            colors={colors}
            icon="chart-box-outline"
            title="No results to show yet"
            message="Results will appear here after an examination is completed and released to your account."
          />
        ) : results.length > 0 ? (
          <>
            <View style={styles.summaryRow}>
              <SummaryCard
                colors={colors}
                icon="text-box-check-outline"
                label="Examinations"
                value={String(results.length)}
              />
              <SummaryCard
                colors={colors}
                icon="chart-line"
                label="Average score"
                value={`${averageScore.toFixed(1)}%`}
              />
              <SummaryCard
                colors={colors}
                icon="target"
                label="Accuracy"
                value={`${getAverageAccuracy(results).toFixed(1)}%`}
              />
            </View>

            <View style={styles.sectionHeading}>
              <Text style={styles.sectionTitle}>All examination results</Text>
              <Text style={styles.sectionCaption}>{results.length} released {results.length === 1 ? 'result' : 'results'}</Text>
            </View>

            {results.map(result => {
              const percentage = getPercentage(result);
              return (
                <View key={result._id} style={styles.resultCard}>
                  <View style={styles.resultHeader}>
                    <View style={styles.resultTitleGroup}>
                      <Text style={styles.resultTitle}>{result.testName}</Text>
                      <Text style={styles.resultSubject}>{result.subject}</Text>
                    </View>
                    <View style={styles.scorePill}>
                      <Text style={styles.scorePillValue}>{percentage.toFixed(1)}%</Text>
                    </View>
                  </View>

                  <Text style={styles.dateText}>{formatDate(result.attemptedAt)}</Text>

                  <View style={styles.scoreSummary}>
                    <View>
                      <Text style={styles.metricLabel}>SCORE</Text>
                      <Text style={styles.scoreValue}>{result.score}<Text style={styles.scoreTotal}> / {result.totalMarks}</Text></Text>
                    </View>
                    <View style={styles.metricDivider} />
                    <Metric label="Correct" value={result.correct} colors={colors} valueColor={colors.success} />
                    <Metric label="Incorrect" value={result.incorrect} colors={colors} valueColor={colors.accent} />
                    <Metric label="Unanswered" value={result.unanswered} colors={colors} />
                  </View>

                  <View style={styles.resultFooter}>
                    <Text style={styles.footerText}>
                      {result.totalQuestions} questions
                    </Text>
                    <Text style={styles.footerText}>
                      <MaterialCommunityIcons name="clock-outline" size={14} color={colors.muted} /> {formatDuration(result.duration)}
                    </Text>
                    {result.percentile > 0 && (
                      <Text style={styles.footerText}>Percentile {result.percentile.toFixed(1)}</Text>
                    )}
                  </View>

                  {result.subjectWiseScores.length > 0 && (
                    <View style={styles.subjectBreakdown}>
                      <Text style={styles.breakdownTitle}>Subject breakdown</Text>
                      {result.subjectWiseScores.map((subject, index) => (
                        <View key={`${subject.subject}-${index}`} style={styles.subjectRow}>
                          <Text style={styles.subjectName}>{subject.subject}</Text>
                          <Text style={styles.subjectScore}>
                            {subject.score} / {subject.maxScore} · {subject.percentage.toFixed(1)}%
                          </Text>
                        </View>
                      ))}
                    </View>
                  )}

                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: bookletLoadingId !== null, busy: bookletLoadingId === result._id }}
                    disabled={bookletLoadingId !== null}
                    onPress={() => void downloadBooklet(result)}
                    style={({ pressed }) => [
                      styles.bookletButton,
                      pressed && bookletLoadingId === null && styles.pressed,
                      bookletLoadingId !== null && styles.bookletButtonDisabled,
                    ]}
                  >
                    {bookletLoadingId === result._id
                      ? <ActivityIndicator size="small" color={colors.onAccent} />
                      : <MaterialCommunityIcons name="download-outline" size={18} color={colors.onAccent} />}
                    <Text style={styles.bookletButtonText}>
                      {bookletLoadingId === result._id ? 'Preparing PDF booklet…' : 'Download entire booklet (PDF)'}
                    </Text>
                  </Pressable>
                  {bookletMessage?.resultId === result._id ? (
                    <Text
                      accessibilityRole={bookletMessage.type === 'error' ? 'alert' : 'text'}
                      style={bookletMessage.type === 'error' ? styles.bookletError : styles.bookletSuccess}
                    >
                      {bookletMessage.text}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function SummaryCard({
  colors,
  icon,
  label,
  value,
}: {
  colors: AppPalette;
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  label: string;
  value: string;
}) {
  const styles = createStyles(colors);
  return (
    <View style={styles.summaryCard}>
      <MaterialCommunityIcons name={icon} size={19} color={colors.accent} />
      <Text style={styles.summaryValue}>{value}</Text>
      <Text style={styles.summaryLabel}>{label}</Text>
    </View>
  );
}

function Metric({
  label,
  value,
  colors,
  valueColor,
}: {
  label: string;
  value: number;
  colors: AppPalette;
  valueColor?: string;
}) {
  const styles = createStyles(colors);
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label.toUpperCase()}</Text>
      <Text style={[styles.metricValue, valueColor ? { color: valueColor } : null]}>{value}</Text>
    </View>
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
    paddingBottom: spacing.xxl,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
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
    fontSize: 14,
    lineHeight: 21,
    marginTop: spacing.sm,
    maxWidth: 420,
  },
  refreshButton: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pressed: { opacity: 0.75 },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 14,
    backgroundColor: colors.surface,
  },
  errorText: { flex: 1, color: colors.text, fontSize: 13, lineHeight: 19 },
  retryButton: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  retryText: { color: colors.accent, fontSize: 13, fontWeight: '800' },
  loading: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xxl },
  loadingText: { color: colors.muted, fontSize: 14 },
  summaryRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl },
  summaryCard: {
    flex: 1,
    minHeight: 104,
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 16,
    borderWidth: 1,
    padding: spacing.md,
  },
  summaryValue: { color: colors.text, fontSize: 20, fontWeight: '800', marginTop: spacing.sm },
  summaryLabel: { color: colors.muted, fontSize: 11, marginTop: 2 },
  sectionHeading: {
    marginTop: spacing.xl,
    marginBottom: spacing.md,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  sectionTitle: { color: colors.text, fontSize: 17, fontWeight: '800' },
  sectionCaption: { color: colors.muted, fontSize: 12 },
  resultCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 18,
    borderWidth: 1,
    marginBottom: spacing.md,
    padding: spacing.lg,
  },
  resultHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  resultTitleGroup: { flex: 1 },
  resultTitle: { color: colors.text, fontSize: 16, fontWeight: '800', lineHeight: 22 },
  resultSubject: { color: colors.muted, fontSize: 12, marginTop: 3 },
  scorePill: {
    backgroundColor: colors.accentSoft,
    borderRadius: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  scorePillValue: { color: colors.accent, fontSize: 15, fontWeight: '800' },
  dateText: { color: colors.muted, fontSize: 12, marginTop: spacing.sm },
  scoreSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  metricLabel: { color: colors.muted, fontSize: 9, fontWeight: '700', letterSpacing: 0.4 },
  scoreValue: { color: colors.text, fontSize: 20, fontWeight: '800', marginTop: 4 },
  scoreTotal: { color: colors.muted, fontSize: 13, fontWeight: '600' },
  metricDivider: { width: 1, alignSelf: 'stretch', backgroundColor: colors.border },
  metric: { alignItems: 'center', gap: 4 },
  metricValue: { color: colors.text, fontSize: 15, fontWeight: '800' },
  resultFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing.lg,
    rowGap: spacing.xs,
    marginTop: spacing.md,
  },
  footerText: { color: colors.muted, fontSize: 11 },
  subjectBreakdown: {
    borderTopColor: colors.border,
    borderTopWidth: 1,
    marginTop: spacing.md,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  breakdownTitle: { color: colors.text, fontSize: 12, fontWeight: '800', marginBottom: 2 },
  subjectRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  subjectName: { color: colors.muted, fontSize: 12, flex: 1 },
  subjectScore: { color: colors.text, fontSize: 12, fontWeight: '700' },
  bookletButton: {
    minHeight: 44,
    marginTop: spacing.lg,
    paddingHorizontal: spacing.md,
    borderRadius: 12,
    backgroundColor: colors.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  bookletButtonDisabled: { opacity: 0.65 },
  bookletButtonText: { color: colors.onAccent, fontSize: 13, fontWeight: '800' },
  bookletError: { color: colors.accent, fontSize: 12, lineHeight: 18, marginTop: spacing.sm },
  bookletSuccess: { color: colors.success, fontSize: 12, lineHeight: 18, marginTop: spacing.sm },
});
