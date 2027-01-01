import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { Fragment, useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Circle, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAuth } from '@/components/AuthProvider';
import { useAppTheme } from '@/components/ThemeProvider';
import { AppPalette, spacing } from '@/constants/theme';
import { getMyResults } from '@/services/apiClient';
import type { StudentExamResult } from '@/services/apiClient';

type Range = '7' | '30' | '90' | 'all';

function filterResults(results: StudentExamResult[], range: Range) {
  if (range === 'all') return results;
  const days = Number(range);
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  return results.filter(result => {
    const time = Date.parse(result.attemptedAt);
    return Number.isFinite(time) && time >= cutoff;
  });
}

function percentage(result: StudentExamResult) {
  return result.totalMarks > 0 ? result.score / result.totalMarks * 100 : 0;
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date unavailable';
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function TrendChart({ results, colors }: { results: StudentExamResult[]; colors: AppPalette }) {
  const width = 320;
  const height = 180;
  const left = 38;
  const right = 12;
  const top = 14;
  const bottom = 34;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const points = results.map((result, index) => {
    const x = results.length === 1 ? left + plotWidth / 2 : left + index / (results.length - 1) * plotWidth;
    const y = top + (1 - percentage(result) / 100) * plotHeight;
    return { x, y, value: percentage(result), date: formatDate(result.attemptedAt) };
  });
  const labels = [0, 25, 50, 75, 100];
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
      {labels.map(label => {
        const y = top + (1 - label / 100) * plotHeight;
        return (
          <Fragment key={label}>
            <Line x1={left} y1={y} x2={width - right} y2={y} stroke={colors.border} strokeWidth={1} />
            <SvgText x={left - 7} y={y + 3} fill={colors.muted} fontSize={9} textAnchor="end">{label}%</SvgText>
          </Fragment>
        );
      })}
      {points.length > 1 && <Polyline points={points.map(point => `${point.x},${point.y}`).join(' ')} fill="none" stroke={colors.accent} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />}
      {points.map((point, index) => (
        <Circle key={index} cx={point.x} cy={point.y} r={4} fill={colors.accent} stroke={colors.surface} strokeWidth={2} />
      ))}
      {points.length === 1 && <SvgText x={points[0].x} y={points[0].y - 10} fill={colors.accent} fontSize={10} fontWeight="700" textAnchor="middle">{points[0].value.toFixed(1)}%</SvgText>}
      {points.length > 0 && (
        <>
          <SvgText x={points[0].x} y={height - 8} fill={colors.muted} fontSize={9} textAnchor="start">{points[0].date}</SvgText>
          {points.length > 1 && <SvgText x={points[points.length - 1].x} y={height - 8} fill={colors.muted} fontSize={9} textAnchor="end">{points[points.length - 1].date}</SvgText>}
        </>
      )}
    </Svg>
  );
}

function SubjectBarChart({ subjects, colors }: {
  subjects: Array<{ name: string; percentage: number | null }>;
  colors: AppPalette;
}) {
  const width = 320;
  const height = 190;
  const left = 38;
  const right = 12;
  const top = 14;
  const bottom = 34;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const labels = [0, 25, 50, 75, 100];
  const slot = plotWidth / Math.max(subjects.length, 1);
  const barWidth = Math.min(42, slot * .62);
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
      {labels.map(label => {
        const y = top + (1 - label / 100) * plotHeight;
        return (
          <Fragment key={label}>
            <Line x1={left} y1={y} x2={width - right} y2={y} stroke={colors.border} strokeWidth={1} />
            <SvgText x={left - 7} y={y + 3} fill={colors.muted} fontSize={9} textAnchor="end">{label}%</SvgText>
          </Fragment>
        );
      })}
      {subjects.map((subject, index) => {
        const value = subject.percentage ?? 0;
        const barHeight = value / 100 * plotHeight;
        const x = left + slot * index + (slot - barWidth) / 2;
        const y = top + plotHeight - barHeight;
        return (
          <Fragment key={subject.name}>
            <Rect x={x} y={y} width={barWidth} height={barHeight} rx={5} fill={colors.accent} />
            <SvgText x={x + barWidth / 2} y={height - 8} fill={colors.muted} fontSize={8} textAnchor="middle">{subject.name.slice(0, 8)}</SvgText>
          </Fragment>
        );
      })}
    </Svg>
  );
}

export default function PerformanceScreen() {
  const { colors } = useAppTheme();
  const { withAccessToken } = useAuth();
  const styles = createStyles(colors);
  const [results, setResults] = useState<StudentExamResult[]>([]);
  const [range, setRange] = useState<Range>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async (showSpinner = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (showSpinner) setLoading(true);
    try {
      setResults(await withAccessToken(getMyResults));
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load performance data.');
    } finally {
      inFlight.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, [withAccessToken]);

  useFocusEffect(useCallback(() => {
    void load(true);
  }, [load]));

  const filtered = useMemo(() => filterResults(
    [...results].sort((left, right) => Date.parse(left.attemptedAt) - Date.parse(right.attemptedAt)),
    range,
  ), [results, range]);
  const valid = filtered.filter(result => result.totalMarks > 0);
  const totalScore = valid.reduce((sum, result) => sum + result.score, 0);
  const totalMarks = valid.reduce((sum, result) => sum + result.totalMarks, 0);
  const averageScore = totalMarks ? totalScore / totalMarks * 100 : null;
  const attempted = valid.reduce((sum, result) => sum + result.correct + result.incorrect, 0);
  const correct = valid.reduce((sum, result) => sum + result.correct, 0);
  const averageAccuracy = attempted ? correct / attempted * 100 : null;
  const solved = valid.reduce((sum, result) => sum + result.correct + result.incorrect, 0);
  const improvement = valid.length >= 2
    ? percentage(valid[valid.length - 1]) - percentage(valid[0])
    : null;

  const subjectMap = new Map<string, { score: number; max: number; tests: number }>();
  valid.forEach(result => result.subjectWiseScores.forEach(subject => {
    const current = subjectMap.get(subject.subject) || { score: 0, max: 0, tests: 0 };
    current.score += subject.score;
    current.max += subject.maxScore;
    current.tests += 1;
    subjectMap.set(subject.subject, current);
  }));
  const subjects = [...subjectMap.entries()].map(([name, value]) => ({
    name,
    percentage: value.max ? value.score / value.max * 100 : null,
    score: value.score,
    max: value.max,
    tests: value.tests,
  }));
  const strongest = [...subjects].filter(subject => subject.percentage !== null)
    .sort((left, right) => (right.percentage ?? 0) - (left.percentage ?? 0))[0];
  const weak = subjects.filter(subject => subject.percentage !== null && subject.percentage < 55);
  const summary = valid.length === 0
    ? 'Complete a mock test to generate your personal performance summary.'
    : `${strongest ? `${strongest.name} is your strongest recorded subject. ` : ''}${weak.length ? `${weak.map(subject => subject.name).join(', ')} needs focused revision. ` : 'Your subject performance is balanced. '}${improvement !== null ? `Your latest score changed by ${improvement >= 0 ? '+' : ''}${improvement.toFixed(1)} percentage points from your first attempt in this period.` : 'More attempts are needed to measure improvement.'}`;

  const refresh = () => {
    setRefreshing(true);
    void load();
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} colors={[colors.accent]} />}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View>
            <Text style={styles.eyebrow}>PERFORMANCE INTELLIGENCE</Text>
            <Text style={styles.title}>Performance</Text>
            <Text style={styles.description}>Complete analytics from your recorded test history.</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={refresh} style={styles.refreshButton}>
            <MaterialCommunityIcons name="refresh" size={21} color={colors.accent} />
          </Pressable>
        </View>

        <View style={styles.rangeRow}>
          {([
            ['7', '7 days'],
            ['30', '30 days'],
            ['90', '90 days'],
            ['all', 'All-time'],
          ] as const).map(([value, label]) => (
            <Pressable
              key={value}
              accessibilityRole="button"
              onPress={() => setRange(value)}
              style={[styles.rangeButton, range === value && styles.rangeButtonActive]}
            >
              <Text style={[styles.rangeText, range === value && styles.rangeTextActive]}>{label}</Text>
            </Pressable>
          ))}
        </View>

        {error ? <View style={styles.errorCard}><Text style={styles.errorText}>{error}</Text></View> : null}
        {loading ? <View style={styles.loading}><ActivityIndicator color={colors.accent} /><Text style={styles.loadingText}>Loading performance…</Text></View> : (
          <>
            <View style={styles.metricsGrid}>
              {[
                ['Average score', averageScore === null ? '—' : `${averageScore.toFixed(1)}%`, 'target'],
                ['Overall accuracy', averageAccuracy === null ? '—' : `${averageAccuracy.toFixed(1)}%`, 'chart-line'],
                ['Examinations', String(valid.length), 'clipboard-text-outline'],
                ['Questions solved', String(solved), 'check-circle-outline'],
                ['Improvement', improvement === null ? '—' : `${improvement >= 0 ? '+' : ''}${improvement.toFixed(1)} pp`, 'trending-up'],
              ].map(([label, value, icon]) => (
                <View key={label} style={styles.metricCard}>
                  <View style={styles.metricIcon}><MaterialCommunityIcons name={icon as never} size={18} color={colors.accent} /></View>
                  <Text style={styles.metricLabel}>{label}</Text>
                  <Text style={styles.metricValue}>{value}</Text>
                </View>
              ))}
            </View>

            <View style={styles.chartGrid}>
              <View style={styles.chartCard}>
                <Text style={styles.cardEyebrow}>TRENDS</Text>
                <Text style={styles.cardTitle}>Test performance</Text>
                {valid.length ? <TrendChart results={valid} colors={colors} /> : <View style={styles.emptyBox}><Text style={styles.emptyText}>No attempts are available for this period.</Text></View>}
              </View>
              <View style={styles.chartCard}>
                <Text style={styles.cardEyebrow}>SUBJECT COMPARISON</Text>
                <Text style={styles.cardTitle}>Score by subject</Text>
                {subjects.length ? <SubjectBarChart subjects={subjects} colors={colors} /> : <View style={styles.emptyBox}><Text style={styles.emptyText}>Subject-wise scores are unavailable.</Text></View>}
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardEyebrow}>SUBJECT COMPARISON</Text>
              <Text style={styles.cardTitle}>Score by subject</Text>
              {subjects.length ? subjects.map(subject => (
                <View key={subject.name} style={styles.subjectRow}>
                  <View style={styles.subjectHeader}>
                    <Text style={styles.subjectName}>{subject.name}</Text>
                    <Text style={styles.subjectPercent}>{subject.percentage?.toFixed(1) ?? '—'}%</Text>
                  </View>
                  <View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${subject.percentage ?? 0}%` }]} /></View>
                  <Text style={styles.subjectMeta}>{subject.score.toFixed(1)} / {subject.max.toFixed(1)} marks · {subject.tests} test{subject.tests === 1 ? '' : 's'}</Text>
                </View>
              )) : <View style={styles.emptyBox}><Text style={styles.emptyText}>Subject-wise scores are unavailable.</Text></View>}
            </View>

            <View style={[styles.card, styles.intelligenceCard]}>
              <Text style={styles.cardEyebrow}>AI PERFORMANCE INTELLIGENCE</Text>
              <Text style={styles.cardTitle}>Personalised performance summary</Text>
              <Text style={styles.summaryText}>{summary}</Text>
            </View>

            <View style={styles.card}>
              <Text style={styles.cardEyebrow}>TEST-WISE HISTORY</Text>
              <Text style={styles.cardTitle}>Recent examinations</Text>
              {valid.length ? [...valid].reverse().slice(0, 10).map(result => (
                <View key={result._id} style={styles.historyRow}>
                  <View style={styles.historyCopy}>
                    <Text style={styles.historyTitle}>{result.testName}</Text>
                    <Text style={styles.historyMeta}>{formatDate(result.attemptedAt)} · {result.subject}</Text>
                  </View>
                  <Text style={styles.historyScore}>{percentage(result).toFixed(1)}%</Text>
                </View>
              )) : <View style={styles.emptyBox}><Text style={styles.emptyText}>No completed tests have been recorded.</Text></View>}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', maxWidth: 620, alignSelf: 'center', padding: spacing.lg, paddingTop: spacing.xl, paddingBottom: spacing.xxl },
  header: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  eyebrow: { color: colors.accent, fontSize: 10, fontWeight: '900', letterSpacing: 1.2 },
  title: { color: colors.text, fontSize: 29, fontWeight: '900', marginTop: spacing.xs },
  description: { color: colors.muted, fontSize: 13, lineHeight: 19, marginTop: spacing.xs },
  refreshButton: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  rangeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: spacing.lg },
  rangeButton: { paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 8, backgroundColor: colors.surface },
  rangeButtonActive: { borderColor: colors.accent, backgroundColor: colors.accent },
  rangeText: { color: colors.muted, fontSize: 11, fontWeight: '700' },
  rangeTextActive: { color: colors.onAccent },
  loading: { minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: 10 },
  loadingText: { color: colors.muted, fontSize: 12 },
  errorCard: { marginTop: spacing.md, padding: 14, borderRadius: 10, backgroundColor: colors.accentSoft },
  errorText: { color: colors.accent, fontSize: 12 },
  metricsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: spacing.lg },
  metricCard: { width: '48%', flexGrow: 1, minWidth: 145, padding: 14, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface },
  metricIcon: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', marginBottom: 8, borderRadius: 9, backgroundColor: colors.accentSoft },
  metricLabel: { color: colors.muted, fontSize: 10, fontWeight: '700' },
  metricValue: { color: colors.text, fontSize: 21, fontWeight: '900', marginTop: 3 },
  chartGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: spacing.lg },
  chartCard: { width: '48%', flexGrow: 1, minWidth: 280, padding: 16, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface },
  card: { marginTop: spacing.lg, padding: 16, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface },
  intelligenceCard: { borderLeftWidth: 4, borderLeftColor: colors.accent },
  cardEyebrow: { color: colors.accent, fontSize: 9, fontWeight: '900', letterSpacing: 1.1 },
  cardTitle: { color: colors.text, fontSize: 17, fontWeight: '800', marginTop: 5, marginBottom: 12 },
  subjectRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  subjectHeader: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  subjectName: { color: colors.text, fontSize: 13, fontWeight: '700' },
  subjectPercent: { color: colors.accent, fontSize: 13, fontWeight: '900' },
  progressTrack: { height: 7, overflow: 'hidden', marginTop: 9, borderRadius: 99, backgroundColor: colors.background },
  progressFill: { height: '100%', borderRadius: 99, backgroundColor: colors.accent },
  subjectMeta: { color: colors.muted, fontSize: 10, marginTop: 7 },
  summaryText: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  emptyBox: { minHeight: 90, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, borderRadius: 10 },
  emptyText: { color: colors.muted, fontSize: 12, textAlign: 'center' },
  historyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  historyCopy: { flex: 1 },
  historyTitle: { color: colors.text, fontSize: 13, fontWeight: '700' },
  historyMeta: { color: colors.muted, fontSize: 10, marginTop: 4 },
  historyScore: { color: colors.accent, fontSize: 15, fontWeight: '900' },
});
