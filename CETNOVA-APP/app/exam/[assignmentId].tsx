import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as NavigationBar from 'expo-navigation-bar';
import * as Network from 'expo-network';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Modal,
  Pressable,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  addExamSecurityEventListener,
  hideExamSystemBars,
  startExamKiosk,
  stopExamKiosk,
} from '@/modules/exam-kiosk/src';
import { useAppTheme } from '@/components/ThemeProvider';
import { useAuth } from '@/components/AuthProvider';
import { MathQuestionContent } from '@/components/MathQuestionContent';
import { AppPalette, spacing } from '@/constants/theme';
import {
  saveAssignedExamProgress,
  startAssignedExam,
  reportAssignedExamIntegrityEvent,
  submitAssignedExam,
} from '@/services/apiClient';
import type {
  AssignedExamQuestion,
  ExamIntegrityEventReason,
  StartedAssignedExam,
  SubmittedAssignedExam,
} from '@/services/apiClient';

type SubjectKey = 'physics' | 'chemistry' | 'mathematics' | 'other';
type QuestionStatus = 'answered' | 'marked' | 'not-answered' | 'answered-marked' | 'not-visited';

const SUBJECTS: Array<{ id: SubjectKey; label: string }> = [
  { id: 'physics', label: 'Physics' },
  { id: 'chemistry', label: 'Chemistry' },
  { id: 'mathematics', label: 'Mathematics' },
];

const QUESTION_STATUS_KEY_PREFIX = 'cetnova.exam-question-state.v1.';
const INTEGRITY_QUEUE_KEY_PREFIX = 'cetnova.exam-integrity-queue.v1.';
const EXAM_INTEGRITY_REASONS = new Set<ExamIntegrityEventReason>([
  'copy_detected',
  'app_background',
  'app_foreground',
  'system_ui_visible',
  'screenshot_detected',
  'screen_recording_detected',
  'screen_recording_stopped',
  'network_disconnected',
  'network_reconnected',
  'unexpected_exam_exit',
]);

type PendingIntegrityEvent = {
  eventId: string;
  reason: ExamIntegrityEventReason;
  answers: Record<string, number>;
  occurredAt: string;
};

function createIntegrityEventId(): string {
  const digits = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  digits[12] = '4';
  digits[16] = ((Number.parseInt(digits[16] ?? '0', 16) & 0x3) | 0x8).toString(16);
  const value = digits.join('');
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Could not load this exam. Please try again.';
}

function remainingTime(exam: StartedAssignedExam): number {
  const startedAt = new Date(exam.attempt.startedAt).getTime();
  const attemptDeadline = startedAt + exam.assignment.duration * 60_000;
  const assignmentDeadline = new Date(exam.assignment.endDateTime).getTime();
  return Math.max(0, Math.ceil((Math.min(attemptDeadline, assignmentDeadline) - Date.now()) / 1000));
}

function elapsedTime(exam: StartedAssignedExam): number {
  return Math.max(0, Math.floor((Date.now() - new Date(exam.attempt.startedAt).getTime()) / 1000));
}

function formatTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return hours > 0
    ? `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${remainder.toString().padStart(2, '0')}`
    : `${minutes.toString().padStart(2, '0')}:${remainder.toString().padStart(2, '0')}`;
}

function subjectKey(value?: string | null): SubjectKey | null {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized.includes('physics')) return 'physics';
  if (normalized.includes('chem')) return 'chemistry';
  if (normalized.includes('math')) return 'mathematics';
  return null;
}

function getQuestionSubject(
  question: AssignedExamQuestion,
  exam: StartedAssignedExam,
): SubjectKey {
  return subjectKey(question.subject) || subjectKey(exam.assignment.subject) || 'other';
}

function encodeQuestionFlags(questionIds: Set<string>, questions: AssignedExamQuestion[]): string {
  const groups = new Array<number>(Math.ceil(questions.length / 4)).fill(0);
  questions.forEach((question, index) => {
    if (questionIds.has(question._id)) {
      groups[Math.floor(index / 4)] = (groups[Math.floor(index / 4)] ?? 0) | (1 << (index % 4));
    }
  });
  return groups.map((group) => group.toString(16)).join('');
}

function decodeQuestionFlags(value: unknown, questions: AssignedExamQuestion[]): Set<string> {
  const expectedLength = Math.ceil(questions.length / 4);
  if (typeof value !== 'string' || value.length !== expectedLength || !/^[0-9a-f]*$/i.test(value)) {
    throw new Error('Saved question status data is incomplete.');
  }
  const ids = new Set<string>();
  questions.forEach((question, index) => {
    const group = Number.parseInt(value[Math.floor(index / 4)] ?? '0', 16);
    if ((group & (1 << (index % 4))) !== 0) ids.add(question._id);
  });
  return ids;
}

function questionStatus(
  question: AssignedExamQuestion,
  answers: Record<string, number>,
  visitedIds: Set<string>,
  reviewedIds: Set<string>,
): QuestionStatus {
  const isAnswered = answers[question._id] !== undefined;
  const isReviewed = reviewedIds.has(question._id);
  if (isAnswered && isReviewed) return 'answered-marked';
  if (isReviewed) return 'marked';
  if (isAnswered) return 'answered';
  if (visitedIds.has(question._id)) return 'not-answered';
  return 'not-visited';
}

function statusLabel(status: QuestionStatus): string {
  switch (status) {
    case 'answered': return 'Answered';
    case 'marked': return 'Marked';
    case 'not-answered': return 'Not answered';
    case 'answered-marked': return 'Answered & Marked';
    case 'not-visited': return 'Not visited';
  }
}

export default function AssignedExamScreen() {
  const { assignmentId } = useLocalSearchParams<{ assignmentId: string }>();
  const { colors } = useAppTheme();
  const { withAccessToken } = useAuth();
  const router = useRouter();
  const styles = createStyles(colors);
  const [exam, setExam] = useState<StartedAssignedExam | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [currentIndex, setCurrentIndex] = useState(0);
  const [activeSubject, setActiveSubject] = useState<SubjectKey>('physics');
  const [visitedIds, setVisitedIds] = useState<Set<string>>(new Set());
  const [reviewedIds, setReviewedIds] = useState<Set<string>>(new Set());
  const [statusAttemptId, setStatusAttemptId] = useState<string | null>(null);
  const [statusHydrated, setStatusHydrated] = useState(false);
  const [statusStorageMessage, setStatusStorageMessage] = useState<string | null>(null);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<SubmittedAssignedExam | null>(null);
  const [paletteVisible, setPaletteVisible] = useState(false);
  const [submissionSummaryVisible, setSubmissionSummaryVisible] = useState(false);
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [subjectPickerVisible, setSubjectPickerVisible] = useState(false);
  const [largeQuestionText, setLargeQuestionText] = useState(false);
  const [kioskActive, setKioskActive] = useState(false);
  const [kioskLocked, setKioskLocked] = useState(false);
  const [kioskReleaseError, setKioskReleaseError] = useState<string | null>(null);
  const [fullscreenMonitorError, setFullscreenMonitorError] = useState<string | null>(null);
  const [violationWarning, setViolationWarning] = useState<{
    count: number;
    maxViolations: number;
    reason: ExamIntegrityEventReason;
  } | null>(null);
  const safeAreaEdges = kioskActive ? [] : ['top', 'bottom'] as const;
  const answersRef = useRef<Record<string, number>>({});
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const statusStorageQueue = useRef<Promise<void>>(Promise.resolve());
  const statusWriteGeneration = useRef(0);
  const loadInFlight = useRef(false);
  const submittingRef = useRef(false);
  const submittedRef = useRef(false);
  const pendingIntegrityEvents = useRef<PendingIntegrityEvent[]>([]);
  const integrityQueue = useRef<Promise<void>>(Promise.resolve());
  const networkDisconnected = useRef(false);
  const violationCountRef = useRef(0);
  const appWasBackgrounded = useRef(false);
  const systemUiWasVisible = useRef(false);
  const lastCopyAttemptAt = useRef(0);
  const resumedAttemptReported = useRef<string | null>(null);
  const integrityReporter = useRef<(reason: ExamIntegrityEventReason) => Promise<void>>(async () => undefined);

  const loadExam = useCallback(async () => {
    if (!assignmentId || loadInFlight.current) return;
    loadInFlight.current = true;
    setLoading(true);
    setLoadError(null);
    setStatusHydrated(false);
    setStatusStorageMessage(null);
    setKioskReleaseError(null);
    setFullscreenMonitorError(null);
    let kioskStarted = false;
    let kioskLockedForAttempt = false;
    try {
      kioskLockedForAttempt = await startExamKiosk();
      kioskStarted = true;
      setKioskActive(true);
      setKioskLocked(kioskLockedForAttempt);
      const started = await withAccessToken((accessToken) => startAssignedExam(assignmentId, accessToken));
      pendingIntegrityEvents.current = [];
      try {
        const storedEvents = await SecureStore.getItemAsync(`${INTEGRITY_QUEUE_KEY_PREFIX}${started.attempt._id}`);
        if (storedEvents) {
          const parsed: unknown = JSON.parse(storedEvents);
          if (!Array.isArray(parsed) || parsed.some((event) => (
            typeof event !== 'object'
            || event === null
            || !('eventId' in event)
            || typeof event.eventId !== 'string'
            || !('reason' in event)
            || typeof event.reason !== 'string'
            || !EXAM_INTEGRITY_REASONS.has(event.reason as ExamIntegrityEventReason)
            || !('answers' in event)
            || typeof event.answers !== 'object'
            || event.answers === null
            || !('occurredAt' in event)
            || typeof event.occurredAt !== 'string'
          ))) {
            throw new Error('Saved exam security events have an unsupported format.');
          }
          pendingIntegrityEvents.current = parsed as PendingIntegrityEvent[];
        }
      } catch (error) {
        setFullscreenMonitorError(`Saved exam security events could not be restored: ${getErrorMessage(error)}`);
      }
      const restoredAnswers = started.attempt.answers || {};
      let restoredVisitedIds = new Set(
        Object.keys(restoredAnswers).filter((id) => started.questions.some((question) => question._id === id)),
      );
      let restoredReviewedIds = new Set<string>();
      let storedQuestionId: string | null = null;
      try {
        const stored = await SecureStore.getItemAsync(`${QUESTION_STATUS_KEY_PREFIX}${started.attempt._id}`);
        if (stored) {
          const parsed: unknown = JSON.parse(stored);
          if (
            typeof parsed !== 'object'
            || parsed === null
            || !('version' in parsed)
            || parsed.version !== 1
            || !('visited' in parsed)
            || !('reviewed' in parsed)
          ) {
            throw new Error('Saved question status data has an unsupported format.');
          }
          restoredVisitedIds = new Set([
            ...restoredVisitedIds,
            ...decodeQuestionFlags(parsed.visited, started.questions),
          ]);
          restoredReviewedIds = decodeQuestionFlags(parsed.reviewed, started.questions);
          if ('currentQuestionId' in parsed && typeof parsed.currentQuestionId === 'string') {
            storedQuestionId = parsed.currentQuestionId;
          }
        }
      } catch (error) {
        setStatusStorageMessage(`Question status could not be restored: ${getErrorMessage(error)}`);
      }

      const restoredIndex = started.questions.findIndex((question) => question._id === storedQuestionId);
      const nextIndex = restoredIndex >= 0 ? restoredIndex : 0;
      const initialQuestion = started.questions[nextIndex];
      if (initialQuestion) restoredVisitedIds.add(initialQuestion._id);
      setExam(started);
      setAnswers(restoredAnswers);
      answersRef.current = restoredAnswers;
      setCurrentIndex(nextIndex);
      if (initialQuestion) setActiveSubject(getQuestionSubject(initialQuestion, started));
      setVisitedIds(restoredVisitedIds);
      setReviewedIds(restoredReviewedIds);
      setStatusAttemptId(started.attempt._id);
      setSecondsRemaining(remainingTime(started));
      setStatusHydrated(true);
    } catch (error) {
      let message = getErrorMessage(error);
      if (kioskStarted) {
        try {
          await stopExamKiosk(kioskLockedForAttempt);
          setKioskActive(false);
          setKioskLocked(false);
        } catch (unlockError) {
          message = `${message} Exam mode could not be released: ${getErrorMessage(unlockError)}`;
        }
      }
      setLoadError(message);
    } finally {
      loadInFlight.current = false;
      setLoading(false);
    }
  }, [assignmentId, withAccessToken]);

  useEffect(() => {
    void loadExam();
  }, [loadExam]);

  const saveProgress = useCallback(async () => {
    const activeExam = exam;
    if (!activeExam || submittedRef.current || submittingRef.current) return;
    const snapshot = { ...answersRef.current };
    const elapsed = elapsedTime(activeExam);
    setSaveState('saving');
    const request = saveQueue.current
      .catch(() => undefined)
      .then(() => withAccessToken((accessToken) => (
        saveAssignedExamProgress(activeExam.attempt._id, snapshot, elapsed, accessToken)
      )));
    saveQueue.current = request;
    try {
      await request;
      setSaveState('saved');
      setSaveError(null);
    } catch (error) {
      setSaveState('error');
      setSaveError(getErrorMessage(error));
    }
  }, [exam, withAccessToken]);

  useEffect(() => {
    if (!exam || submitted) return undefined;
    const timeout = setTimeout(() => void saveProgress(), 300);
    return () => clearTimeout(timeout);
  }, [answers, exam, saveProgress, submitted]);

  useEffect(() => {
    if (!exam || submitted) return undefined;
    const interval = setInterval(() => void saveProgress(), 15_000);
    return () => clearInterval(interval);
  }, [exam, saveProgress, submitted]);

  useEffect(() => {
    if (!exam || !statusHydrated || statusAttemptId !== exam.attempt._id) return;
    const statusSnapshot = JSON.stringify({
      version: 1,
      visited: encodeQuestionFlags(visitedIds, exam.questions),
      reviewed: encodeQuestionFlags(reviewedIds, exam.questions),
      currentQuestionId: exam.questions[currentIndex]?._id ?? null,
    });
    const generation = statusWriteGeneration.current + 1;
    statusWriteGeneration.current = generation;
    const request = statusStorageQueue.current
      .catch(() => undefined)
      .then(() => SecureStore.setItemAsync(
        `${QUESTION_STATUS_KEY_PREFIX}${exam.attempt._id}`,
        statusSnapshot,
      ));
    statusStorageQueue.current = request;
    void request.then(() => {
      if (generation === statusWriteGeneration.current) {
        setStatusStorageMessage((message) => message?.startsWith('Question status could not be saved:')
          ? null
          : message);
      }
    }).catch((error: unknown) => {
      if (generation === statusWriteGeneration.current) {
        setStatusStorageMessage(`Question status could not be saved: ${getErrorMessage(error)}`);
      }
    });
  }, [currentIndex, exam, reviewedIds, statusAttemptId, statusHydrated, visitedIds]);

  const finishSubmission = useCallback(async () => {
    if (!exam || submittingRef.current || submittedRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    const snapshot = { ...answersRef.current };
    const elapsed = elapsedTime(exam);
    const request = saveQueue.current
      .catch(() => undefined)
      .then(() => withAccessToken((accessToken) => (
        submitAssignedExam(exam.attempt._id, snapshot, elapsed, accessToken)
      )));
    saveQueue.current = request.then(() => undefined, () => undefined);
    try {
      const response = await request;
      submittedRef.current = true;
      setSubmitted(response);
      setSaveState('saved');
      setSubmissionSummaryVisible(false);
      try {
        await stopExamKiosk(kioskLocked);
        setKioskActive(false);
        setKioskLocked(false);
      } catch (error) {
        setKioskReleaseError(`Your submission is saved, but device exam mode could not be released: ${getErrorMessage(error)}`);
      }
    } catch (error) {
      setSubmitError(getErrorMessage(error));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [exam, kioskLocked, withAccessToken]);

  const flushIntegrityEvents = useCallback(async (attemptId: string) => {
    const request = integrityQueue.current
      .catch(() => undefined)
      .then(async () => {
        while (pendingIntegrityEvents.current.length > 0) {
          const event = pendingIntegrityEvents.current[0];
          if (!event) return;
          const storageKey = `${INTEGRITY_QUEUE_KEY_PREFIX}${attemptId}`;
          try {
            await SecureStore.setItemAsync(storageKey, JSON.stringify(pendingIntegrityEvents.current));
          } catch (error) {
            setFullscreenMonitorError(`Exam security events could not be saved locally: ${getErrorMessage(error)}`);
          }

          let response;
          try {
            response = await withAccessToken((accessToken) => (
              reportAssignedExamIntegrityEvent(
                attemptId,
                event.eventId,
                event.reason,
                event.answers,
                event.occurredAt,
                accessToken,
              )
            ));
          } catch (error) {
            setFullscreenMonitorError(`The administrator could not be alerted about ${event.reason.replaceAll('_', ' ')}: ${getErrorMessage(error)}`);
            return;
          }

          const remaining = pendingIntegrityEvents.current.slice(1);
          pendingIntegrityEvents.current = remaining;
          try {
            if (remaining.length) await SecureStore.setItemAsync(storageKey, JSON.stringify(remaining));
            else await SecureStore.deleteItemAsync(storageKey);
          } catch (error) {
            setFullscreenMonitorError(`The exam security event queue could not be updated: ${getErrorMessage(error)}`);
          }

          setFullscreenMonitorError(null);
          violationCountRef.current = response.violationCount;
          if (response.event.violationNumber !== null) {
            setViolationWarning({
              count: response.violationCount,
              maxViolations: response.maxViolations,
              reason: event.reason,
            });
          } else if (event.reason === 'app_foreground' && response.violationCount > 0) {
            setViolationWarning({
              count: response.violationCount,
              maxViolations: response.maxViolations,
              reason: 'app_foreground',
            });
          }
          if (response.autoSubmitted && !submittedRef.current) {
            pendingIntegrityEvents.current = [];
            await SecureStore.deleteItemAsync(storageKey).catch((error: unknown) => {
              setFullscreenMonitorError(`The exam security event queue could not be cleared: ${getErrorMessage(error)}`);
            });
            await finishSubmission();
          }
        }
      });
    integrityQueue.current = request;
    await request;
  }, [finishSubmission, withAccessToken]);

  const reportIntegrityEvent = useCallback(async (reason: ExamIntegrityEventReason) => {
    const attemptId = exam?.attempt._id;
    if (!attemptId || submittedRef.current) return;
    if (!EXAM_INTEGRITY_REASONS.has(reason)) {
      setFullscreenMonitorError(`Unsupported exam security event: ${reason}`);
      return;
    }

    const isViolation = [
      'app_background',
      'system_ui_visible',
      'screenshot_detected',
      'screen_recording_detected',
      'unexpected_exam_exit',
    ].includes(reason);
    if (isViolation) {
      const count = violationCountRef.current + 1;
      violationCountRef.current = count;
      setViolationWarning({
        count,
        maxViolations: exam.assignment.maxViolations ?? 3,
        reason,
      });
    }
    pendingIntegrityEvents.current = [
      ...pendingIntegrityEvents.current,
      {
        eventId: createIntegrityEventId(),
        reason,
        answers: { ...answersRef.current },
        occurredAt: new Date().toISOString(),
      },
    ];
    await flushIntegrityEvents(attemptId);
  }, [exam, flushIntegrityEvents]);
  integrityReporter.current = reportIntegrityEvent;

  const reportCopyAttempt = useCallback(() => {
    const now = Date.now();
    if (now - lastCopyAttemptAt.current < 3_000) return;
    lastCopyAttemptAt.current = now;
    void reportIntegrityEvent('copy_detected');
  }, [reportIntegrityEvent]);

  useEffect(() => {
    if (!exam) return undefined;
    return () => {
      if (!submittedRef.current && AppState.currentState === 'active') {
        void integrityReporter.current('unexpected_exam_exit');
      }
    };
  }, [exam?.attempt._id]);

  useEffect(() => {
    if (!exam || submitted || secondsRemaining > 0 || submittingRef.current) return;
    void finishSubmission();
  }, [exam, finishSubmission, secondsRemaining, submitted]);

  useEffect(() => {
    if (!exam || submitted) return undefined;
    const timer = setInterval(() => {
      const next = remainingTime(exam);
      setSecondsRemaining((current) => current === next ? current : next);
    }, 1000);
    return () => clearInterval(timer);
  }, [exam, submitted]);

  useEffect(() => {
    const attemptId = exam?.attempt._id;
    if (!attemptId || submitted) return undefined;

    let active = true;
    const updateNetworkState = (state: Network.NetworkState) => {
      if (!active || (state.isConnected === undefined && state.isInternetReachable === undefined)) return;
      const disconnected = state.isConnected === false || state.isInternetReachable === false;
      if (networkDisconnected.current === disconnected) return;
      networkDisconnected.current = disconnected;
      void reportIntegrityEvent(disconnected ? 'network_disconnected' : 'network_reconnected');
    };
    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (!active) return;
      if (nextState === 'background') {
        if (!appWasBackgrounded.current) {
          appWasBackgrounded.current = true;
          void reportIntegrityEvent('app_background');
        }
        return;
      }
      if (nextState === 'active' && appWasBackgrounded.current) {
        appWasBackgrounded.current = false;
        void reportIntegrityEvent('app_foreground');
        void hideExamSystemBars().catch((error: unknown) => {
          setFullscreenMonitorError(`Fullscreen could not be restored: ${getErrorMessage(error)}`);
        });
      }
      if (nextState === 'active') {
        void Network.getNetworkStateAsync().then(updateNetworkState).catch((error: unknown) => {
          setFullscreenMonitorError(`Network monitoring could not be refreshed: ${getErrorMessage(error)}`);
        });
      }
    });
    if (AppState.currentState === 'background' && !appWasBackgrounded.current) {
      appWasBackgrounded.current = true;
      void reportIntegrityEvent('app_background');
    }
    const navigationBarSubscription = Platform.OS === 'android'
      ? NavigationBar.addVisibilityListener(({ visibility }) => {
        if (!active) return;
        if (visibility !== 'hidden' && AppState.currentState === 'active' && !systemUiWasVisible.current) {
          systemUiWasVisible.current = true;
          void reportIntegrityEvent('system_ui_visible');
          void hideExamSystemBars().catch((error: unknown) => {
            setFullscreenMonitorError(`Fullscreen could not be restored: ${getErrorMessage(error)}`);
          });
        } else if (visibility === 'hidden') {
          systemUiWasVisible.current = false;
        }
      })
      : null;

    const captureSubscription = addExamSecurityEventListener(({ type }) => {
      if (!active) return;
      void reportIntegrityEvent(type);
    });
    const networkSubscription = Network.addNetworkStateListener(updateNetworkState);
    void Network.getNetworkStateAsync().then(updateNetworkState).catch((error: unknown) => {
      setFullscreenMonitorError(`Network monitoring could not start: ${getErrorMessage(error)}`);
    });

    if (pendingIntegrityEvents.current.length) void flushIntegrityEvents(attemptId);
    if (exam.resumed && resumedAttemptReported.current !== attemptId) {
      resumedAttemptReported.current = attemptId;
      void reportIntegrityEvent('app_foreground');
    }
    return () => {
      active = false;
      appStateSubscription.remove();
      navigationBarSubscription?.remove();
      captureSubscription.remove();
      networkSubscription.remove();
    };
  }, [exam?.attempt._id, flushIntegrityEvents, reportIntegrityEvent, submitted]);

  useEffect(() => {
    if (!exam || submitted) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      Alert.alert(
        'Exam in progress',
        kioskLocked
          ? 'This device is locked to the examination until you submit.'
          : 'Leaving the exam will send an alert to your administrator. Submit the exam when you are finished.',
      );
      return true;
    });
    return () => subscription.remove();
  }, [exam, kioskLocked, submitted]);

  const visitQuestion = (index: number) => {
    if (!exam || index < 0 || index >= exam.questions.length) return;
    const question = exam.questions[index];
    if (!question) return;
    setCurrentIndex(index);
    setActiveSubject(getQuestionSubject(question, exam));
    setVisitedIds((current) => current.has(question._id)
      ? current
      : new Set([...current, question._id]));
  };

  const chooseAnswer = (questionId: string, optionIndex: number) => {
    const nextAnswers = { ...answersRef.current, [questionId]: optionIndex };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    setVisitedIds((current) => current.has(questionId)
      ? current
      : new Set([...current, questionId]));
    setSaveState('idle');
  };

  const clearResponse = (questionId: string) => {
    if (answersRef.current[questionId] === undefined || submitting) return;
    const nextAnswers = { ...answersRef.current };
    delete nextAnswers[questionId];
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    setSaveState('idle');
  };

  const toggleReview = (questionId: string) => {
    setVisitedIds((current) => current.has(questionId)
      ? current
      : new Set([...current, questionId]));
    setReviewedIds((current) => {
      const next = new Set(current);
      if (next.has(questionId)) next.delete(questionId);
      else next.add(questionId);
      return next;
    });
  };

  const requestSubmit = () => {
    if (!exam || submitting || submitted) return;
    setSubmissionSummaryVisible(true);
  };

  const goBackToExams = () => router.replace('/(tabs)/exams');

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea} edges={safeAreaEdges}>
        <StatusBar hidden={kioskActive} />
        <Stack.Screen options={{ gestureEnabled: false }} />
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={styles.mutedText}>Loading your exam…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (loadError || !exam) {
    return (
      <SafeAreaView style={styles.safeArea} edges={safeAreaEdges}>
        <StatusBar hidden={kioskActive} />
        <Stack.Screen options={{ gestureEnabled: false }} />
        <View style={styles.centered}>
          <View style={styles.errorIcon}>
            <MaterialCommunityIcons name="alert-circle-outline" size={31} color={colors.accent} />
          </View>
          <Text style={styles.resultTitle}>Exam could not be opened</Text>
          <Text style={styles.mutedText}>{loadError || 'The assigned exam is unavailable.'}</Text>
          <Pressable onPress={() => void loadExam()} style={styles.primaryButton}>
            <Text style={styles.primaryButtonText}>Try again</Text>
          </Pressable>
          <Pressable onPress={goBackToExams} style={styles.secondaryButton}>
            <Text style={styles.secondaryButtonText}>Back to exams</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (submitted) {
    return (
      <SafeAreaView style={styles.safeArea} edges={safeAreaEdges}>
        <StatusBar hidden={kioskActive} />
        <Stack.Screen options={{ gestureEnabled: false }} />
        <View style={styles.centered}>
          <View style={styles.successIcon}>
            <MaterialCommunityIcons name="check-bold" size={31} color={colors.success} />
          </View>
          <Text style={styles.resultTitle}>Exam submitted</Text>
          <Text style={styles.mutedText}>
            {submitted.result
              ? `Score: ${submitted.result.score} / ${submitted.result.totalMarks}`
              : 'Your submission is saved. Results will be shown when they are released.'}
          </Text>
          {kioskReleaseError ? <Text style={styles.submitErrorText}>{kioskReleaseError}</Text> : null}
          <Pressable onPress={goBackToExams} style={styles.primaryButton}>
            <Text style={styles.primaryButtonText}>Back to exams</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const question = exam.questions[currentIndex];
  if (!question) {
    return (
      <SafeAreaView style={styles.safeArea} edges={safeAreaEdges}>
        <StatusBar hidden={kioskActive} />
        <View style={styles.centered}>
          <Text style={styles.resultTitle}>No questions are available</Text>
          <Pressable onPress={goBackToExams} style={styles.primaryButton}>
            <Text style={styles.primaryButtonText}>Back to exams</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const selectedAnswer = answers[question._id];
  const answeredCount = exam.questions.filter((item) => answers[item._id] !== undefined).length;
  const unansweredCount = exam.questions.length - answeredCount;
  const reviewCount = reviewedIds.size;
  const answeredMarkedCount = exam.questions.filter((item) => (
    answers[item._id] !== undefined && reviewedIds.has(item._id)
  )).length;
  const markedCount = reviewCount - answeredMarkedCount;
  const notVisitedCount = exam.questions.filter((item) => !visitedIds.has(item._id)).length;
  const notAnsweredVisitedCount = exam.questions.filter((item) => (
    visitedIds.has(item._id)
    && answers[item._id] === undefined
    && !reviewedIds.has(item._id)
  )).length;
  const uncategorizedQuestions = exam.questions.some((item) => getQuestionSubject(item, exam) === 'other');
  const subjectTabs = uncategorizedQuestions
    ? [...SUBJECTS, { id: 'other' as const, label: exam.assignment.subject?.trim() || 'Other' }]
    : SUBJECTS;
  const subjectQuestionIndices = exam.questions.flatMap((item, index) => (
    getQuestionSubject(item, exam) === activeSubject ? [index] : []
  ));
  const subjectPosition = subjectQuestionIndices.indexOf(currentIndex);
  const subjectCount = subjectQuestionIndices.length;
  const activeSubjectLabel = subjectTabs.find((subject) => subject.id === activeSubject)?.label || 'Subject';
  const statusCounts: Array<{ status: QuestionStatus; count: number; icon: keyof typeof MaterialCommunityIcons.glyphMap }> = [
    { status: 'answered', count: answeredCount - answeredMarkedCount, icon: 'check-circle-outline' },
    { status: 'marked', count: markedCount, icon: 'bookmark-outline' },
    { status: 'not-answered', count: notAnsweredVisitedCount, icon: 'close-circle-outline' },
    { status: 'answered-marked', count: answeredMarkedCount, icon: 'bookmark-check-outline' },
    { status: 'not-visited', count: notVisitedCount, icon: 'eye-off-outline' },
  ];

  return (
    <SafeAreaView style={styles.safeArea} edges={safeAreaEdges}>
      <StatusBar hidden={kioskActive} />
      <Stack.Screen options={{ gestureEnabled: false }} />
      <View style={styles.screen}>
        <View style={styles.topControls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Choose subject, currently ${activeSubjectLabel}`}
            onPress={() => setSubjectPickerVisible(true)}
            style={styles.subjectSelector}
          >
            <Text style={styles.subjectSelectorText} numberOfLines={1}>{activeSubjectLabel}</Text>
            <MaterialCommunityIcons name="chevron-down" size={17} color={colors.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Question palette, ${answeredCount} of ${exam.questions.length} answered`}
            onPress={() => setPaletteVisible(true)}
            style={styles.paletteCounter}
          >
            <MaterialCommunityIcons name="view-grid-outline" size={17} color={colors.accent} />
            <Text style={styles.paletteCounterText}>{answeredCount}/{exam.questions.length}</Text>
          </Pressable>
          <View style={[styles.compactTimer, secondsRemaining <= 300 && styles.timerWarning]}>
            <MaterialCommunityIcons
              name="timer-outline"
              size={16}
              color={secondsRemaining <= 300 ? colors.accent : colors.text}
            />
            <Text style={[styles.timerText, secondsRemaining <= 300 && styles.timerTextWarning]}>
              {formatTime(secondsRemaining)}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Exam settings"
            onPress={() => setSettingsVisible(true)}
            style={styles.topSettingsButton}
          >
            <MaterialCommunityIcons name="cog-outline" size={18} color={colors.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={requestSubmit}
            style={styles.exitButton}
          >
            <Text style={styles.exitButtonText}>Exit</Text>
          </Pressable>
        </View>

        <View style={styles.questionHeaderCard}>
          <View style={styles.questionNumberBadge}>
            <Text style={styles.questionNumberBadgeText}>{subjectPosition + 1}</Text>
          </View>
          <View style={styles.questionHeaderCopy}>
            <Text style={styles.questionHeaderTitle} numberOfLines={2}>
              {activeSubjectLabel}{question.chapter ? ` · ${question.chapter}` : ''}
            </Text>
            <Text style={styles.questionHeaderDescription} numberOfLines={2}>
              {exam.assignment.mockTestName} · +{question.marks ?? 1} Marks
              {Number(question.negativeMarks) > 0 ? ` · −${question.negativeMarks} Negative Marking` : ' · No Negative Marking'}
              {' · Total '}{exam.questions.length}
            </Text>
            <Text style={styles.questionHeaderAttempt}>
              Attempt {exam.attempt.attemptNumber ?? 1} · Question {currentIndex + 1} of {exam.questions.length}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Report a problem with this question"
            onPress={() => Alert.alert(
              'Report question issue',
              `Contact your CETNova exam administrator and mention question ${currentIndex + 1} in ${exam.assignment.mockTestName}.`,
            )}
            style={styles.reportButton}
          >
            <MaterialCommunityIcons name="alert-circle-outline" size={17} color={colors.muted} />
            <Text style={styles.reportButtonText}>Report Error</Text>
          </Pressable>
        </View>


        <ScrollView
          style={styles.questionScroll}
          contentContainerStyle={styles.questionContent}
          showsVerticalScrollIndicator={false}
          key={question._id}
        >
          <MathQuestionContent
            question={question}
            selectedIndex={selectedAnswer}
            colors={colors}
            textScale={largeQuestionText ? 1.15 : 1}
            onSelect={(optionIndex) => chooseAnswer(question._id, optionIndex)}
            onCopyAttempt={reportCopyAttempt}
          />
        </ScrollView>

        <View style={styles.footer}>
          <View style={styles.saveStatus}>
            <MaterialCommunityIcons
              name={saveState === 'saving' ? 'sync' : saveState === 'error' ? 'alert-circle-outline' : 'cloud-check-outline'}
              size={15}
              color={saveState === 'error' ? colors.accent : colors.muted}
            />
            <Text style={[styles.saveText, saveState === 'error' && styles.saveTextError]} numberOfLines={1}>
              {saveState === 'saving'
                ? 'Saving answers…'
                : saveState === 'error'
                  ? saveError || 'Answers could not be saved'
                  : saveState === 'saved'
                    ? 'Answers saved'
                    : `${answeredCount} of ${exam.questions.length} answered`}
            </Text>
          </View>
          {!kioskLocked ? (
            <Text style={styles.storageErrorText}>
                    Fullscreen is active. Leaving the app will alert your administrator; device locking is unavailable in this build.
            </Text>
          ) : null}
          {fullscreenMonitorError ? (
            <Text style={styles.storageErrorText} numberOfLines={2}>{fullscreenMonitorError}</Text>
          ) : null}
          {statusStorageMessage ? (
            <Text style={styles.storageErrorText} numberOfLines={2}>{statusStorageMessage}</Text>
          ) : null}
          {submitError ? (
            <View style={styles.submitError}>
              <Text style={styles.submitErrorText}>{submitError}</Text>
              <Pressable onPress={() => void finishSubmission()} style={styles.retrySubmit}>
                <Text style={styles.retrySubmitText}>Retry submit</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={styles.footerButtons}>
            <Pressable
              accessibilityRole="button"
              disabled={subjectPosition <= 0 || submitting}
              onPress={() => visitQuestion(subjectQuestionIndices[subjectPosition - 1] ?? -1)}
              style={[styles.footerSecondaryButton, (subjectPosition <= 0 || submitting) && styles.disabledControl]}
            >
              <MaterialCommunityIcons name="chevron-left" size={20} color={colors.text} />
              <Text style={styles.actionButtonText}>Prev</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: reviewedIds.has(question._id) }}
              disabled={submitting}
              onPress={() => toggleReview(question._id)}
              style={[
                styles.footerSecondaryButton,
                reviewedIds.has(question._id) && styles.reviewButtonActive,
                submitting && styles.disabledControl,
              ]}
            >
              <MaterialCommunityIcons
                name={reviewedIds.has(question._id) ? 'bookmark' : 'bookmark-outline'}
                size={17}
                color={reviewedIds.has(question._id) ? colors.accent : colors.text}
              />
              <Text style={styles.actionButtonText}>{reviewedIds.has(question._id) ? 'Marked' : 'Mark'}</Text>
            </Pressable>
          </View>
          <View style={styles.footerButtons}>
            <Pressable
              accessibilityRole="button"
              disabled={selectedAnswer === undefined || submitting}
              onPress={() => clearResponse(question._id)}
              style={[styles.clearButton, (selectedAnswer === undefined || submitting) && styles.disabledControl]}
            >
              <MaterialCommunityIcons name="restore" size={17} color={colors.accent} />
              <Text style={styles.clearButtonText}>Clear</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={subjectPosition >= subjectCount - 1 || submitting}
              onPress={() => visitQuestion(subjectQuestionIndices[subjectPosition + 1] ?? -1)}
              style={[styles.nextButton, (subjectPosition >= subjectCount - 1 || submitting) && styles.disabledControl]}
            >
              <Text style={styles.nextButtonText}>Next</Text>
              <MaterialCommunityIcons name="chevron-right" size={20} color={colors.onAccent} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={submitting}
              onPress={requestSubmit}
              style={[styles.submitButton, submitting && styles.disabledControl]}
            >
              <Text style={styles.submitButtonText}>Submit</Text>
            </Pressable>
          </View>
        </View>
      </View>

      <Modal
        visible={subjectPickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSubjectPickerVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close subject selector"
            style={StyleSheet.absoluteFill}
            onPress={() => setSubjectPickerVisible(false)}
          />
          <View style={styles.subjectPickerDialog}>
            <Text style={styles.sheetTitle}>Choose Subject</Text>
            {subjectTabs.map((subject) => {
              const indices = exam.questions.flatMap((item, index) => (
                getQuestionSubject(item, exam) === subject.id ? [index] : []
              ));
              const subjectAnswered = indices.filter((index) => {
                const item = exam.questions[index];
                return item ? answers[item._id] !== undefined : false;
              }).length;
              return (
                <Pressable
                  key={subject.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: activeSubject === subject.id, disabled: indices.length === 0 }}
                  disabled={indices.length === 0 || submitting}
                  onPress={() => {
                    visitQuestion(indices[0] ?? -1);
                    setSubjectPickerVisible(false);
                  }}
                  style={[
                    styles.subjectOption,
                    activeSubject === subject.id && styles.subjectOptionActive,
                    indices.length === 0 && styles.disabledControl,
                  ]}
                >
                  <Text style={[styles.subjectOptionName, activeSubject === subject.id && styles.subjectOptionNameActive]}>
                    {subject.label}
                  </Text>
                  <Text style={styles.subjectOptionCount}>
                    {subjectAnswered}/{indices.length} answered
                  </Text>
                </Pressable>
              );
            })}
            <Pressable onPress={() => setSubjectPickerVisible(false)} style={styles.sheetCloseAction}>
              <Text style={styles.sheetCloseActionText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={paletteVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPaletteVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close question palette"
            style={StyleSheet.absoluteFill}
            onPress={() => setPaletteVisible(false)}
          />
          <View style={styles.paletteDialog}>
            <View style={styles.sheetHeader}>
              <View>
                <Text style={styles.sheetTitle}>QUESTION PALETTE</Text>
                <Text style={styles.sheetSubtitle}>{answeredCount} of {exam.questions.length} answered</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close question palette"
                onPress={() => setPaletteVisible(false)}
                style={styles.sheetCloseButton}
              >
                <MaterialCommunityIcons name="close" size={21} color={colors.text} />
              </Pressable>
            </View>
            <View style={styles.legend}>
              {statusCounts.map(({ status, count }) => (
                <View key={status} style={styles.legendItem}>
                  <View style={[styles.legendMarker, questionStatusStyle(status, styles)]} />
                  <Text style={styles.legendText}>{statusLabel(status)} ({count})</Text>
                </View>
              ))}
            </View>
            <ScrollView style={styles.paletteList} contentContainerStyle={styles.paletteGrid}>
              {exam.questions.map((item, index) => {
                const status = questionStatus(item, answers, visitedIds, reviewedIds);
                return (
                  <View key={item._id} style={styles.paletteCell}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Question ${index + 1}, ${statusLabel(status)}`}
                      accessibilityState={{ selected: index === currentIndex }}
                      onPress={() => {
                        visitQuestion(index);
                        setPaletteVisible(false);
                      }}
                      style={[
                        styles.paletteQuestion,
                        questionStatusStyle(status, styles),
                        index === currentIndex && styles.currentPaletteQuestion,
                      ]}
                    >
                      <Text style={[
                        styles.paletteQuestionText,
                        ['answered', 'marked', 'answered-marked'].includes(status) && styles.paletteStatusText,
                      ]}>{index + 1}</Text>
                      {status === 'marked' || status === 'answered-marked' ? (
                        <MaterialCommunityIcons name="bookmark" size={11} color={colors.accent} style={styles.paletteReviewIcon} />
                      ) : null}
                    </Pressable>
                  </View>
                );
              })}
            </ScrollView>
            <Pressable onPress={() => setPaletteVisible(false)} style={styles.sheetCloseAction}>
              <Text style={styles.sheetCloseActionText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={submissionSummaryVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSubmissionSummaryVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Return to examination"
            style={StyleSheet.absoluteFill}
            onPress={() => setSubmissionSummaryVisible(false)}
          />
          <View style={styles.summaryDialog}>
            <Text style={styles.sheetTitle}>End Examination?</Text>
            <Text style={styles.sheetSubtitle}>Review your progress before confirming submission.</Text>
            <View style={styles.summaryRows}>
              {[
                ['Total questions', exam.questions.length],
                ['Answered', answeredCount],
                ['Unanswered', unansweredCount],
                ['Marked for Review', reviewCount],
                ['Not Visited', notVisitedCount],
              ].map(([label, count]) => (
                <View key={String(label)} style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>{label}</Text>
                  <Text style={styles.summaryCount}>{count}</Text>
                </View>
              ))}
            </View>
            {submitError ? <Text style={styles.submitErrorText}>{submitError}</Text> : null}
            <Pressable
              accessibilityRole="button"
              disabled={submitting}
              onPress={() => setSubmissionSummaryVisible(false)}
              style={styles.returnButton}
            >
              <Text style={styles.returnButtonText}>Return to Examination</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={submitting}
              onPress={() => void finishSubmission()}
              style={[styles.confirmSubmitButton, submitting && styles.disabledControl]}
            >
              {submitting ? <ActivityIndicator size="small" color={colors.onAccent} /> : null}
              <Text style={styles.confirmSubmitText}>
                {submitting ? 'Submitting…' : submitError ? 'Retry Submission' : 'Confirm Submission'}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={settingsVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSettingsVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close exam settings"
            style={StyleSheet.absoluteFill}
            onPress={() => setSettingsVisible(false)}
          />
          <View style={styles.summaryDialog}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Exam Settings</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close exam settings"
                onPress={() => setSettingsVisible(false)}
                style={styles.sheetCloseButton}
              >
                <MaterialCommunityIcons name="close" size={21} color={colors.text} />
              </Pressable>
            </View>
            <Text style={styles.settingLabel}>Question text size</Text>
            <View style={styles.settingOptions}>
              {[
                { label: 'Standard', value: false },
                { label: 'Large', value: true },
              ].map((option) => (
                <Pressable
                  key={option.label}
                  accessibilityRole="button"
                  accessibilityState={{ selected: largeQuestionText === option.value }}
                  onPress={() => setLargeQuestionText(option.value)}
                  style={[
                    styles.settingOption,
                    largeQuestionText === option.value && styles.settingOptionActive,
                  ]}
                >
                  <Text style={[
                    styles.settingOptionText,
                    largeQuestionText === option.value && styles.settingOptionTextActive,
                  ]}>{option.label}</Text>
                </Pressable>
              ))}
            </View>
            <Pressable onPress={() => setSettingsVisible(false)} style={styles.sheetCloseAction}>
              <Text style={styles.sheetCloseActionText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <Modal
        visible={Boolean(violationWarning)}
        animationType="fade"
        onRequestClose={() => setViolationWarning(null)}
      >
        <View style={{
          flex: 1,
          justifyContent: 'center',
          padding: spacing.lg,
          backgroundColor: (violationWarning?.count ?? 0) >= 3
            ? '#7f1d1d'
            : violationWarning?.count === 2 ? '#c2410c' : '#a16207',
        }}>
          <View style={{ padding: spacing.lg, borderRadius: 18, backgroundColor: '#ffffff' }}>
            <MaterialCommunityIcons
              name={(violationWarning?.count ?? 0) >= 3 ? 'alert-octagon' : 'alert'}
              size={42}
              color={(violationWarning?.count ?? 0) >= 3 ? '#b91c1c' : violationWarning?.count === 2 ? '#ea580c' : '#ca8a04'}
            />
            <Text style={{ marginTop: spacing.md, fontSize: 24, fontWeight: '800', color: '#111827' }}>
              {(violationWarning?.count ?? 0) >= 3
                ? 'Final exam warning'
                : violationWarning?.count === 2 ? 'Second exam warning' : 'Exam warning'}
            </Text>
            <Text style={{ marginTop: spacing.sm, fontSize: 16, lineHeight: 24, color: '#374151' }}>
              {violationWarning?.reason === 'app_background'
                ? 'CETNova was moved to the background. Do not leave the examination again.'
                : violationWarning?.reason === 'system_ui_visible'
                  ? 'System navigation was opened during the examination.'
                  : violationWarning?.reason === 'screenshot_detected'
                    ? 'A screenshot was detected during the examination.'
                        : violationWarning?.reason === 'screen_recording_detected'
                          ? 'Screen recording was detected during the examination.'
                          : 'A previous examination policy violation was recorded.'}
            </Text>
            <Text style={{ marginTop: spacing.sm, fontSize: 15, fontWeight: '700', color: '#111827' }}>
              Violation {violationWarning?.count} of {violationWarning?.maxViolations} permitted
            </Text>
            <Text style={{ marginTop: spacing.sm, fontSize: 14, lineHeight: 21, color: '#4b5563' }}>
              {violationWarning && violationWarning.count > violationWarning.maxViolations
                ? 'Your exam has been submitted automatically under the exam security policy.'
                : violationWarning && violationWarning.count >= 3
                  ? 'The administrator has been notified. Exceeding the permitted limit will submit your exam automatically.'
                  : 'This incident has been recorded and reported to the examination administrator.'}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setViolationWarning(null)}
              style={{
                marginTop: spacing.lg,
                minHeight: 48,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 10,
                backgroundColor: '#111827',
              }}
            >
              <Text style={{ color: '#ffffff', fontWeight: '800' }}>Return to examination</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function questionStatusStyle(
  status: QuestionStatus,
  styles: ReturnType<typeof createStyles>,
) {
  switch (status) {
    case 'answered': return styles.questionAnswered;
    case 'marked': return styles.questionMarked;
    case 'not-answered': return styles.questionNotAnswered;
    case 'answered-marked': return styles.questionAnsweredMarked;
    case 'not-visited': return styles.questionNotVisited;
  }
}

const createStyles = (colors: AppPalette) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  screen: { flex: 1, width: '100%', maxWidth: 700, alignSelf: 'center' },
  topControls: {
    minHeight: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  subjectSelector: {
    flex: 1,
    minWidth: 66,
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 2,
    paddingHorizontal: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
  },
  subjectSelectorText: { flexShrink: 1, color: colors.text, fontSize: 10, fontWeight: '700' },
  paletteCounter: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 7,
    borderRadius: 10,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  paletteCounterText: { color: colors.accent, fontSize: 10, fontWeight: '900' },
  compactTimer: {
    minWidth: 84,
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  topSettingsButton: {
    width: 31,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
  },
  exitButton: {
    height: 36,
    minWidth: 39,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    borderRadius: 9,
    backgroundColor: colors.accent,
  },
  exitButtonText: { color: colors.onAccent, fontSize: 11, fontWeight: '900' },
  questionHeaderCard: {
    minHeight: 92,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.sm,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    padding: spacing.sm,
    borderRadius: 13,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  questionNumberBadge: {
    width: 31,
    height: 31,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: colors.accent,
  },
  questionNumberBadgeText: { color: colors.onAccent, fontSize: 13, fontWeight: '900' },
  questionHeaderCopy: { flex: 1, minWidth: 0, gap: 3 },
  questionHeaderTitle: { color: colors.text, fontSize: 11, fontWeight: '900' },
  questionHeaderDescription: { color: colors.muted, fontSize: 9, lineHeight: 13 },
  questionHeaderAttempt: { color: colors.success, fontSize: 9, fontWeight: '700' },
  reportButton: { width: 49, alignItems: 'center', justifyContent: 'center', gap: 2 },
  reportButtonText: { color: colors.muted, fontSize: 8, textAlign: 'center' },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    gap: spacing.md,
  },
  mutedText: { color: colors.muted, fontSize: 14, lineHeight: 21, textAlign: 'center' },
  brandHeader: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  brandLogo: { width: 35, height: 35 },
  brandCopy: { flex: 1, minWidth: 0 },
  brandName: { color: colors.text, fontSize: 16, fontWeight: '900' },
  headerExamName: { color: colors.muted, fontSize: 10, fontWeight: '600' },
  profileSummary: { maxWidth: 102, alignItems: 'center', flexDirection: 'row', gap: 5 },
  profileAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
  },
  profileInitial: { color: colors.accent, fontSize: 12, fontWeight: '900' },
  profileName: { flexShrink: 1, color: colors.text, fontSize: 10, fontWeight: '700' },
  headerIconButton: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  examInformation: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 7,
  },
  examInformationTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  examInformationCopy: { flex: 1, minWidth: 0, gap: 2 },
  testNumber: { color: colors.text, fontSize: 14, fontWeight: '900' },
  examType: { color: colors.muted, fontSize: 10 },
  liveStatus: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.success },
  liveStatusText: { color: colors.success, fontSize: 9, fontWeight: '800' },
  timerPill: {
    minWidth: 94,
    minHeight: 39,
    paddingHorizontal: 8,
    borderRadius: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  timerWarning: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  timerText: { color: colors.text, fontSize: 13, fontWeight: '900', fontVariant: ['tabular-nums'] },
  timerTextWarning: { color: colors.accent },
  timerCaption: { color: colors.muted, fontSize: 8 },
  overallProgressHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  overallProgressLabel: { color: colors.text, fontSize: 10, fontWeight: '700' },
  overallProgressValue: { color: colors.muted, fontSize: 10, fontWeight: '600' },
  progressTrack: { height: 4, overflow: 'hidden', borderRadius: 2, backgroundColor: colors.border },
  progressFill: { height: 4, borderRadius: 2, backgroundColor: colors.accent },
  subjectScroll: { flexGrow: 0, maxHeight: 56 },
  subjectTabs: { flexDirection: 'row', gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  subjectTab: {
    minWidth: 126,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: 11,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  subjectTabActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  subjectName: { color: colors.text, fontSize: 11, fontWeight: '800' },
  subjectNameActive: { color: colors.accent },
  subjectCount: { color: colors.muted, fontSize: 8 },
  subjectCountActive: { color: colors.accent },
  statusSummary: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    marginHorizontal: spacing.md,
    paddingVertical: 4,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  statusItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 1 },
  statusCount: { color: colors.text, fontSize: 11, fontWeight: '900' },
  statusLabel: { color: colors.muted, fontSize: 8, textAlign: 'center' },
  questionStrip: {
    minHeight: 43,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
  },
  stripArrow: {
    width: 30,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  nearbyQuestions: { flexGrow: 1, justifyContent: 'center', gap: spacing.xs },
  nearbyQuestion: {
    width: 31,
    height: 31,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    borderWidth: 1,
  },
  nearbyQuestionText: { color: colors.text, fontSize: 10, fontWeight: '800' },
  currentNearbyQuestion: { borderWidth: 2, borderColor: colors.accent },
  currentNearbyQuestionText: { color: colors.accent },
  questionAnswered: { backgroundColor: colors.success, borderColor: colors.success },
  questionMarked: { backgroundColor: '#F59E0B', borderColor: '#F59E0B' },
  questionNotAnswered: { backgroundColor: '#FEE2E2', borderColor: '#FCA5A5' },
  questionAnsweredMarked: { backgroundColor: '#7C3AED', borderColor: '#7C3AED' },
  questionNotVisited: { backgroundColor: colors.border, borderColor: colors.border },
  disabledControl: { opacity: 0.45 },
  questionScroll: { flex: 1, minHeight: 0 },
  questionContent: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md },
  questionMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    marginBottom: 5,
  },
  questionLabel: { flex: 1, color: colors.text, fontSize: 11, fontWeight: '800' },
  reviewButton: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
  },
  reviewButtonActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  reviewButtonText: { color: colors.muted, fontSize: 9, fontWeight: '700' },
  reviewButtonTextActive: { color: colors.accent },
  questionDetails: { alignItems: 'flex-end', marginBottom: 5 },
  marksLabel: { color: colors.muted, fontSize: 10, fontWeight: '700' },
  footer: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xs,
    backgroundColor: colors.background,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  saveStatus: { minHeight: 19, flexDirection: 'row', alignItems: 'center', gap: 6 },
  saveText: { flex: 1, color: colors.muted, fontSize: 9 },
  saveTextError: { color: colors.accent },
  storageErrorText: { color: colors.accent, fontSize: 9, lineHeight: 13, paddingBottom: 3 },
  submitError: { paddingVertical: spacing.xs, gap: 4 },
  submitErrorText: { color: colors.accent, fontSize: 10, lineHeight: 14 },
  retrySubmit: { alignSelf: 'flex-start', paddingVertical: 3 },
  retrySubmitText: { color: colors.accent, fontSize: 11, fontWeight: '800' },
  footerButtons: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  actionButton: {
    minHeight: 41,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: 11,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionButtonText: { color: colors.text, fontSize: 10, fontWeight: '700' },
  footerSecondaryButton: {
    minHeight: 38,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    marginBottom: spacing.xs,
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  clearButton: {
    minHeight: 38,
    flex: 0.65,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  clearButtonText: { color: colors.accent, fontSize: 11, fontWeight: '700' },
  nextButton: {
    minHeight: 41,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: 11,
    backgroundColor: colors.accent,
  },
  nextButtonText: { color: colors.onAccent, fontSize: 11, fontWeight: '800' },
  submitButton: {
    minHeight: 38,
    flex: 0.8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: colors.accent,
  },
  submitButtonText: { color: colors.onAccent, fontSize: 11, fontWeight: '800' },
  bottomActions: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.xs, minHeight: 39 },
  paletteButton: { flex: 1, minHeight: 37, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  paletteButtonText: { color: colors.text, fontSize: 10, fontWeight: '800' },
  actionDivider: { width: 1, height: 25, backgroundColor: colors.border },
  endTestButton: { flex: 1, minHeight: 37, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  endTestText: { color: colors.accent, fontSize: 10, fontWeight: '900' },
  modalBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.md,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  paletteDialog: {
    width: '86%',
    maxWidth: 350,
    height: '90%',
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    borderRadius: 8,
    backgroundColor: colors.surface,
  },
  subjectPickerDialog: {
    width: '90%',
    maxWidth: 360,
    padding: spacing.md,
    borderRadius: 14,
    backgroundColor: colors.surface,
  },
  subjectOption: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: colors.border,
  },
  subjectOptionActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  subjectOptionName: { color: colors.text, fontSize: 12, fontWeight: '800' },
  subjectOptionNameActive: { color: colors.accent },
  subjectOptionCount: { color: colors.muted, fontSize: 10 },
  bottomSheet: {
    maxHeight: '86%',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: colors.background,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, marginBottom: spacing.md },
  sheetTitle: { color: colors.text, fontSize: 18, fontWeight: '900' },
  sheetSubtitle: { color: colors.muted, fontSize: 11, marginTop: 3 },
  sheetCloseButton: {
    width: 35,
    height: 35,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  paletteList: { flex: 1 },
  paletteGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingBottom: spacing.md },
  paletteCell: { width: '20%', padding: 4 },
  paletteQuestion: {
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
  },
  paletteQuestionText: { color: colors.text, fontSize: 12, fontWeight: '800' },
  paletteStatusText: { color: colors.onAccent },
  currentPaletteQuestion: { borderWidth: 2, borderColor: colors.accent },
  currentPaletteQuestionText: { color: colors.accent },
  paletteReviewIcon: { position: 'absolute', top: 3, right: 3 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendMarker: { width: 12, height: 12, borderWidth: 1, borderRadius: 4 },
  legendText: { color: colors.muted, fontSize: 9 },
  sheetCloseAction: {
    minHeight: 43,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  sheetCloseActionText: { color: colors.text, fontSize: 13, fontWeight: '800' },
  summaryDialog: {
    marginHorizontal: spacing.lg,
    marginBottom: 'auto',
    marginTop: 'auto',
    padding: spacing.lg,
    borderRadius: 20,
    backgroundColor: colors.background,
  },
  summaryRows: { marginVertical: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  summaryRow: { minHeight: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: colors.border },
  summaryLabel: { color: colors.text, fontSize: 12 },
  summaryCount: { color: colors.text, fontSize: 12, fontWeight: '900' },
  returnButton: { minHeight: 43, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  returnButtonText: { color: colors.text, fontSize: 12, fontWeight: '800' },
  confirmSubmitButton: {
    minHeight: 45,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.sm,
    borderRadius: 12,
    backgroundColor: colors.accent,
  },
  confirmSubmitText: { color: colors.onAccent, fontSize: 12, fontWeight: '900' },
  settingLabel: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  settingOptions: { flexDirection: 'row', gap: spacing.sm, marginVertical: spacing.md },
  settingOption: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 11, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  settingOptionActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  settingOptionText: { color: colors.text, fontSize: 12, fontWeight: '700' },
  settingOptionTextActive: { color: colors.accent },
  errorIcon: {
    width: 64,
    height: 64,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSoft,
  },
  successIcon: {
    width: 64,
    height: 64,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.success,
  },
  resultTitle: { color: colors.text, fontSize: 22, fontWeight: '800', textAlign: 'center' },
  secondaryButton: { padding: spacing.md },
  secondaryButtonText: { color: colors.accent, fontSize: 13, fontWeight: '800' },
  primaryButton: {
    minHeight: 46,
    minWidth: 140,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    borderRadius: 13,
    backgroundColor: colors.accent,
  },
  primaryButtonText: { color: colors.onAccent, fontSize: 13, fontWeight: '800' },
});
