import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { ApiResponseError, questionsAPI, usersAPI, testsAPI, mockTestsAPI, mockTestAssignmentsAPI, session, Question, type AuthUser, type StartedMockTest, type TestResult } from '../lib/api'
import ExamSuccessPage from './ExamSuccessPage'
import ExamResultDashboard from './ExamResultDashboard'
import FormattedSolution from './FormattedSolution'
import RichQuestionContent from './RichQuestionContent'
import { generateQuestionExplanation } from '../lib/openrouter'
import FullscreenWarningModal from './FullscreenWarningModal'
import SubmissionAnimation from './SubmissionAnimation'
import { useFullscreenGuard } from '../lib/useFullscreenGuard'
import { selectConfiguredQuestions } from '../lib/mockTestQuestionSet'
import { getQuestionMarks } from '../lib/questionMarks'
import '../mocktests.css'
import '../results.css'
import '../testInterface.css'

const QUESTION_ORDER_KEY = 'cet_exam_question_order_v2'
const EMPTY_QUESTION_IDS: string[] = []
const getAssignedElapsedSeconds = (startedAt: string) =>
  Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000))

const shuffleQuestionsBySubject = (items: Question[]): Question[] => {
  const grouped = new Map<string, Question[]>()
  const subjectOrder: string[] = []

  items.forEach(question => {
    const subject = question.subject?.trim() || 'General'
    if (!grouped.has(subject)) {
      grouped.set(subject, [])
      subjectOrder.push(subject)
    }
    grouped.get(subject)?.push(question)
  })

  return subjectOrder.flatMap(subject => {
    const questions = [...(grouped.get(subject) || [])]
    for (let index = questions.length - 1; index > 0; index -= 1) {
      const randomIndex = Math.floor(Math.random() * (index + 1))
      ;[questions[index], questions[randomIndex]] = [questions[randomIndex], questions[index]]
    }
    return questions
  })
}

const clearQuestionOrder = () => {
  localStorage.removeItem('cet_exam_question_order')
  localStorage.removeItem(QUESTION_ORDER_KEY)
}

const normalizeQuestion = (question: Partial<Question> & { [key: string]: any }): Question => ({
  _id: String(question._id || ''),
  subject: question.subject || 'General',
  chapter: question.chapter,
  subTopic: question.subTopic,
  topic: question.topic || 'General',
  text: question.text || '',
  imageUrl: question.imageUrl,
  imageAltText: question.imageAltText,
  options: Array.isArray(question.options) ? question.options : [],
  solution: question.solution,
  correctIndex: Number(question.correctIndex ?? 0),
  marks: getQuestionMarks(question.subject, Number(question.marks ?? 2)),
  negativeMarks: Number(question.negativeMarks ?? 0),
  difficulty: (question.difficulty as Question['difficulty']) || 'Easy',
  isActive: question.isActive !== false,
  createdAt: question.createdAt,
})

const saveQuestionOrder = (questions: Question[]) => {
  localStorage.setItem(QUESTION_ORDER_KEY, JSON.stringify(questions.map(question => question._id)))
}

const loadQuestionOrder = (): string[] => {
  const savedOrder = localStorage.getItem(QUESTION_ORDER_KEY)
  if (!savedOrder) return []
  try {
    return JSON.parse(savedOrder)
  } catch {
    return []
  }
}

const parseStoredRecord = <T extends Record<string, unknown>>(value: string | null): T => {
  if (!value) return {} as T
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as T : {} as T
  } catch {
    return {} as T
  }
}

const normalizeQuestionTimes = (value: Record<string, unknown>) => Object.fromEntries(
  Object.entries(value)
    .filter(([, seconds]) => Number.isInteger(Number(seconds)) && Number(seconds) >= 0 && Number(seconds) <= 36000)
    .map(([questionId, seconds]) => [questionId, Number(seconds)]),
)

export default function TestInterface({ 
  onClose, 
  onBackRequest,
  onBackToAnalysis,
  onResultSaved,
  examName = 'MHT-CET Mock Test',
  mockTestId,
  durationMinutes = 120,
  questionCount,
  questionIds = EMPTY_QUESTION_IDS,
  reviewResultId,
  reviewMode = false, 
  pastAnswers, 
  pastResultData,
  assignedAttempt,
  onAssignedSave,
  onAssignedSubmit,
  onAssignedSubmitted,
  onAssignedRetake,
}: { 
  onClose: () => void; 
  onBackRequest?: () => void;
  onBackToAnalysis?: () => void;
  onResultSaved?: (result: any) => void;
  examName?: string;
  mockTestId?: string;
  durationMinutes?: number;
  questionCount?: number;
  questionIds?: string[];
  reviewResultId?: string;
  reviewMode?: boolean;
  pastAnswers?: Record<string, number>;
  pastResultData?: any;
  assignedAttempt?: StartedMockTest;
  onAssignedSave?: (answers: Record<string, number>, timeSpent: number, questionTimeSpent?: Record<string, number>) => Promise<void>;
  onAssignedSubmit?: (answers: Record<string, number>, timeSpent: number, questionTimeSpent?: Record<string, number>) => Promise<{ result?: TestResult }>;
  onAssignedSubmitted?: () => Promise<void> | void;
  onAssignedRetake?: () => void;
}) {
  const questionIdsKey = JSON.stringify(questionIds)
  const visitedQuestionsStorageKey = assignedAttempt
    ? `cet_assigned_visited_${assignedAttempt.attempt._id}`
    : `cet_test_visited_${mockTestId || examName}`
  const questionTimeStorageKey = assignedAttempt
    ? `cet_assigned_question_time_${assignedAttempt.attempt._id}`
    : `cet_exam_question_time_${mockTestId || examName}`
  const questionTimeSpentRef = useRef<Record<string, number>>({
    ...normalizeQuestionTimes(parseStoredRecord<Record<string, unknown>>(sessionStorage.getItem(questionTimeStorageKey))),
    ...normalizeQuestionTimes(assignedAttempt?.attempt.questionTimeSpent || {}),
  })
  const activeQuestionTimerRef = useRef<{ questionId: string; startedAt: number } | null>(null)
  const questionTimingFinalizedRef = useRef(false)
  const [questions, setQuestions] = useState<Question[]>(() => assignedAttempt?.questions.map(normalizeQuestion) || [])
  const [loading, setLoading] = useState(!assignedAttempt)
  const [error, setError] = useState<string | null>(null)
  const [currentIndex, setCurrentIndex] = useState<number>(() => {
    if (reviewMode) return 0
    if (assignedAttempt) {
      const savedIndex = Number(sessionStorage.getItem(`cet_assigned_question_${assignedAttempt.attempt._id}`))
      return Number.isInteger(savedIndex) && savedIndex >= 0 ? savedIndex : 0
    }
    const saved = localStorage.getItem('cet_exam_current_index')
    const parsed = saved ? Number.parseInt(saved, 10) : 0
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0
  })
  const [answers, setAnswers] = useState<Record<string, number>>(() => {
    if (assignedAttempt) return assignedAttempt.attempt.answers || {}
    if (pastAnswers) return pastAnswers
    const saved = parseStoredRecord<Record<string, unknown>>(localStorage.getItem('cet_exam_answers'))
    return Object.fromEntries(Object.entries(saved)
      .filter(([, value]) => Number.isInteger(Number(value)))
      .map(([key, value]) => [key, Number(value)]))
  }) // questionId -> selected option index
  const [marked, setMarked] = useState<Record<string, boolean>>(() => {
    if (assignedAttempt) {
      try {
        return JSON.parse(sessionStorage.getItem(`cet_assigned_marked_${assignedAttempt.attempt._id}`) || '{}')
      } catch {
        return {}
      }
    }
    const saved = parseStoredRecord<Record<string, unknown>>(localStorage.getItem('cet_exam_marked'))
    return Object.fromEntries(Object.entries(saved)
      .filter(([, value]) => typeof value === 'boolean')
      .map(([key, value]) => [key, value]))
  })
  const [visitedQuestionIds, setVisitedQuestionIds] = useState<Set<string>>(() => {
    if (reviewMode) return new Set()
    try {
      const saved = sessionStorage.getItem(visitedQuestionsStorageKey)
      const ids: unknown = saved ? JSON.parse(saved) : []
      return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [])
    } catch {
      return new Set()
    }
  })
  const [mobilePaletteOpen, setMobilePaletteOpen] = useState(false)
  const [timeRemaining, setTimeRemaining] = useState<number>(() => {
    if (assignedAttempt) {
      const elapsed = Math.max(0, Math.floor((Date.now() - Date.parse(assignedAttempt.attempt.startedAt)) / 1000))
      const untilExpiry = Math.ceil((Date.parse(assignedAttempt.assignment.endDateTime) - Date.now()) / 1000)
      return Math.max(0, Math.min(assignedAttempt.assignment.duration * 60 - elapsed, untilExpiry))
    }
    if (reviewMode) return durationMinutes * 60
    const savedTime = Number(localStorage.getItem('cet_exam_time_remaining'))
    const savedDuration = Number(localStorage.getItem('cet_exam_duration_minutes'))
    const savedTestName = localStorage.getItem('cet_exam_name')
    const matchesCurrentTest = savedDuration === durationMinutes && savedTestName === examName
    return matchesCurrentTest && Number.isFinite(savedTime) && savedTime >= 0
      ? Math.min(savedTime, durationMinutes * 60)
      : durationMinutes * 60
  }) // exam duration in seconds
  const [timeElapsed, setTimeElapsed] = useState<number>(() => {
    if (assignedAttempt) {
      return Math.max(0, Math.floor((Date.now() - Date.parse(assignedAttempt.attempt.startedAt)) / 1000))
    }
    if (reviewMode) return 0
    const saved = localStorage.getItem('cet_exam_time_elapsed')
    const savedDuration = Number(localStorage.getItem('cet_exam_duration_minutes'))
    const savedTestName = localStorage.getItem('cet_exam_name')
    return savedDuration === durationMinutes && savedTestName === examName && saved
      ? Math.max(0, parseInt(saved, 10))
      : 0
  }) // Track actual elapsed time

  const [submitted, setSubmitted] = useState(reviewMode)
  const [assignedResult, setAssignedResult] = useState<TestResult | null>(null)
  const [savedResultId, setSavedResultId] = useState<string | undefined>(reviewResultId)
  const [assignedReviewLoaded, setAssignedReviewLoaded] = useState(false)
  const [assignedReviewError, setAssignedReviewError] = useState<string | null>(null)
  const [assignedSaveError, setAssignedSaveError] = useState<string | null>(null)
  const [integrityEventError, setIntegrityEventError] = useState<string | null>(null)
  const lastCopyAttemptAt = useRef(0)
  const assignedMode = Boolean(assignedAttempt)

  // Set ongoing test indicator in localStorage for Dashboard resume card
  useEffect(() => {
    if (reviewMode || assignedMode || submitted) return
    const user = session.get<AuthUser>()
    localStorage.setItem('cet_inProgressTest', JSON.stringify({
      userId: user?.id || user?._id || null,
      title: examName,
      mockTestId: mockTestId || null,
      durationMinutes,
      questionCount: questionCount ?? questions.length,
      questionIds,
      message: 'Exam in progress. Resume to continue.'
    }))
  }, [assignedMode, durationMinutes, examName, mockTestId, questionCount, questionIds, questions.length, reviewMode, submitted])

  // Sync state changes to localStorage to handle page reload and cross-page access
  useEffect(() => {
    if (reviewMode) return
    if (assignedAttempt) {
      const key = `cet_assigned_question_${assignedAttempt.attempt._id}`
      if (submitted) sessionStorage.removeItem(key)
      else sessionStorage.setItem(key, currentIndex.toString())
      return
    }
    if (assignedMode) return
    localStorage.setItem('cet_exam_current_index', currentIndex.toString())
  }, [assignedAttempt, assignedMode, currentIndex, reviewMode, submitted])

  useEffect(() => {
    if (reviewMode || assignedMode) return
    localStorage.setItem('cet_exam_answers', JSON.stringify(answers))
  }, [answers, assignedMode, reviewMode])

  useEffect(() => {
    if (reviewMode || !questions[currentIndex]) return
    const questionId = questions[currentIndex]._id
    setVisitedQuestionIds(previous => {
      if (previous.has(questionId)) return previous
      return new Set(previous).add(questionId)
    })
  }, [currentIndex, questions, reviewMode])

  useEffect(() => {
    if (reviewMode) return
    if (submitted) sessionStorage.removeItem(visitedQuestionsStorageKey)
    else sessionStorage.setItem(visitedQuestionsStorageKey, JSON.stringify([...visitedQuestionIds]))
  }, [reviewMode, submitted, visitedQuestionIds, visitedQuestionsStorageKey])

  useEffect(() => {
    if (reviewMode || assignedMode) {
      if (assignedAttempt) {
        const key = `cet_assigned_marked_${assignedAttempt.attempt._id}`
        if (submitted) sessionStorage.removeItem(key)
        else sessionStorage.setItem(key, JSON.stringify(marked))
      }
      return
    }
    localStorage.setItem('cet_exam_marked', JSON.stringify(marked))
  }, [assignedAttempt, assignedMode, marked, reviewMode, submitted])

  useEffect(() => {
    if (reviewMode || assignedMode) return
    localStorage.setItem('cet_exam_time_remaining', timeRemaining.toString())
    localStorage.setItem('cet_exam_duration_minutes', durationMinutes.toString())
    localStorage.setItem('cet_exam_name', examName)
  }, [assignedMode, durationMinutes, examName, reviewMode, timeRemaining])

  useEffect(() => {
    if (reviewMode || assignedMode) return
    localStorage.setItem('cet_exam_time_elapsed', timeElapsed.toString())
  }, [assignedMode, timeElapsed, reviewMode])

  useEffect(() => {
    setCurrentIndex(index => questions.length > 0
      ? Math.min(index, questions.length - 1)
      : 0)
  }, [questions.length])

  const [result, setResult] = useState<{
    total: number
    answered: number
    marked: number
    notAnswered: number
    correct: number
    incorrect: number
    score: number
    maxScore: number
    duration: number
  } | null>(pastResultData || null)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const [lightboxImage, setLightboxImage] = useState<string | null>(null)
  const [showSuccessPage, setShowSuccessPage] = useState(false)
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [reviewQuestionsLoaded, setReviewQuestionsLoaded] = useState(false)
  const [reviewQuestionsError, setReviewQuestionsError] = useState('')
  const reviewRequestIdRef = useRef(0)
  const [expiryNoticeVisible, setExpiryNoticeVisible] = useState(false)
  const autoExpirySubmitStartedRef = useRef(false)
  const [showResultPage, setShowResultPage] = useState(reviewMode)
  const [confirmationId, setConfirmationId] = useState<string>('')
  const [user, setUser] = useState<{ name: string; mhcetId?: string; email: string } | null>(() => {
    const s = session.get<AuthUser>()
    return s ? { name: s.name || 'Student', mhcetId: s.mhcetId, email: s.email } : null
  })
  const [aiSolutions, setAiSolutions] = useState<Record<string, string>>({})
  const [loadingAiSolution, setLoadingAiSolution] = useState<Record<string, boolean>>({})
  const [showReportModal, setShowReportModal] = useState(false)
  const [reportType, setReportType] = useState('')
  const [reportNote, setReportNote] = useState('')
  const [reportSuccess, setReportSuccess] = useState(false)
  const assignedReviewMode = Boolean(assignedAttempt && submitted && assignedReviewLoaded && !showResultPage && !showSuccessPage)
  const isReviewMode = reviewMode || submitted || assignedReviewMode

  useEffect(() => {
    if (questions.length > 0 && currentIndex >= questions.length) {
      setCurrentIndex(questions.length - 1)
    }
  }, [currentIndex, questions.length])

  const captureQuestionTimeSpent = (stop = false) => {
    const active = activeQuestionTimerRef.current
    if (active) {
      const elapsedSeconds = Math.floor((Date.now() - active.startedAt) / 1000)
      if (elapsedSeconds > 0) {
        questionTimeSpentRef.current[active.questionId] =
          (questionTimeSpentRef.current[active.questionId] || 0) + elapsedSeconds
      }
      activeQuestionTimerRef.current = stop
        ? null
        : { ...active, startedAt: Date.now() }
    }
    if (!questionTimingFinalizedRef.current) {
      try {
        sessionStorage.setItem(questionTimeStorageKey, JSON.stringify(questionTimeSpentRef.current))
      } catch (storageError) {
        console.warn('Could not persist question timing locally:', storageError)
      }
    }
    return { ...questionTimeSpentRef.current }
  }

  const resumeQuestionTimer = () => {
    const question = questions[currentIndex]
    if (question?._id && !reviewMode && !submitted) {
      activeQuestionTimerRef.current = { questionId: question._id, startedAt: Date.now() }
    }
  }

  useEffect(() => {
    if (reviewMode || submitted) {
      activeQuestionTimerRef.current = null
      return
    }
    const question = questions[currentIndex]
    if (!question?._id) return
    activeQuestionTimerRef.current = { questionId: question._id, startedAt: Date.now() }
    return () => {
      captureQuestionTimeSpent(true)
    }
  }, [currentIndex, questions, reviewMode, submitted, questionTimeStorageKey])

  // Full-screen guard — active only during the live exam (not review/result/loading)
  const examActive = !reviewMode && !submitted && !loading && !showResultPage && !showSuccessPage
  const { warningType, fullscreenSupported, timerPaused: guardTimerPaused, requestFullscreen, dismissFocusWarning } = useFullscreenGuard(examActive)
  const timerPaused = guardTimerPaused && !assignedMode

  useEffect(() => {
    if (!assignedAttempt || !examActive) return
    const onCopy = () => {
      const selection = window.getSelection()
      const anchor = selection?.anchorNode
      const selectedElement = anchor instanceof Element ? anchor : anchor?.parentElement
      if (!selection || selection.isCollapsed || !selectedElement?.closest('.test-question-area')) return

      const now = Date.now()
      if (now - lastCopyAttemptAt.current < 3_000) return
      lastCopyAttemptAt.current = now
      void mockTestAssignmentsAPI.reportCopyAttempt(assignedAttempt.attempt._id)
        .then(() => setIntegrityEventError(null))
        .catch(error => {
          console.error('Failed to report an exam copy attempt:', error)
          setIntegrityEventError('A copy attempt alert could not be sent. Check the exam connection.')
        })
    }

    document.addEventListener('copy', onCopy, true)
    return () => document.removeEventListener('copy', onCopy, true)
  }, [assignedAttempt, examActive])

  // Load user data on mount
  useEffect(() => {
    const loadUser = async () => {
      try {
        const userData = await usersAPI.me()
        console.log('User data loaded:', userData)
        // Accept any valid user data, even if incomplete
        if (userData && (userData.name || userData.email)) {
          setUser({
            name: userData.name || 'Student',
            mhcetId: userData.mhcetId,
            email: userData.email,
          })
        } else {
          console.warn('User data invalid:', userData)
          // Set minimal fallback to prevent N/A
          setUser({
            name: 'Student',
            mhcetId: undefined,
            email: '',
          })
        }
      } catch (error) {
        console.error('Failed to load user data:', error)
        // Set fallback user data so the page doesn't show N/A
        setUser({
          name: 'Student',
          mhcetId: undefined,
          email: '',
        })
      }
    }
    loadUser()
  }, [])

  // Start test when component mounts
  useEffect(() => {
    console.log('TestInterface mounted, questions loaded:', questions.length)
  }, [questions.length])

  const getQuestionResultState = (index: number) => {
    try {
      const q = questions[index]
      if (!q) return 'unattempted'
      const selected = Number(answers[q._id])
      const correctIndex = Number(q.correctIndex ?? 0)
      if (answers[q._id] === undefined) {
        // Check if marked for review
        if (marked[q._id]) return 'review'
        return 'unattempted'
      }
      if (selected === correctIndex) return 'correct'
      return 'incorrect'
    } catch (err) {
      console.error('Error in getQuestionResultState:', err)
      return 'unattempted'
    }
  }

  const calculateResult = () => {
    const total = questions.length
    const answered = Object.keys(answers).length
    const markedCount = Object.values(marked).filter(Boolean).length
    const notAnswered = total - answered
    let correct = 0
    let incorrect = 0
    let score = 0
    let maxScore = 0

    const isMhtCet = !examName?.toLowerCase().includes('jee') && !examName?.toLowerCase().includes('neet')

    questions.forEach(question => {
      const normalizedMarks = Number(question.marks ?? 0)
      const normalizedNegativeMarks = isMhtCet ? 0 : Number(question.negativeMarks ?? 0)
      const normalizedCorrectIndex = Number(question.correctIndex ?? 0)
      maxScore += normalizedMarks
      const selectedRaw = answers[question._id]
      if (selectedRaw === undefined) return
      const selected = Number(selectedRaw)
      if (selected === normalizedCorrectIndex) {
        correct += 1
        score += normalizedMarks
      } else {
        incorrect += 1
        score -= normalizedNegativeMarks
      }
    })

    return {
      total,
      answered,
      marked: markedCount,
      notAnswered,
      correct,
      incorrect,
      score: Math.max(score, 0),
      maxScore,
      duration: timeElapsed, // Use actual elapsed time
    }
  }

  const loadSubmittedReview = (resultId: string) => {
    const requestId = ++reviewRequestIdRef.current
    setReviewQuestionsLoaded(false)
    setReviewQuestionsError('')
    void testsAPI.getReview(resultId).then(review => {
      if (requestId !== reviewRequestIdRef.current) return
      if (!Array.isArray(review.questions) || review.questions.length === 0) {
        throw new Error('No question review is available for this submitted test.')
      }
      setQuestions(review.questions.map(normalizeQuestion))
      setAnswers(review.result.answers || {})
      setReviewQuestionsLoaded(true)
    }).catch(reviewError => {
      if (requestId !== reviewRequestIdRef.current) return
      console.error('Failed to load submitted test review:', reviewError)
      setReviewQuestionsError(reviewError instanceof Error
        ? reviewError.message
        : 'Question-by-question review is temporarily unavailable.')
    })
  }

  useEffect(() => () => {
    reviewRequestIdRef.current += 1
  }, [])

  const submitTest = async () => {
    if (isSubmitting || submitted || reviewMode) return
    setIsSubmitting(true)
    setSubmitError(null)
    const questionTimeSpent = captureQuestionTimeSpent(true)
    if (assignedAttempt) {
      try {
        if (!onAssignedSubmit) throw new Error('Assigned-test submission is unavailable. Return to the assigned tests and retry.')
        const response = await onAssignedSubmit(answers, getAssignedElapsedSeconds(assignedAttempt.attempt.startedAt), questionTimeSpent)
        const submittedResult = response.result || null
        setAssignedResult(submittedResult)
        if (submittedResult) {
          setSavedResultId(submittedResult._id)
          setResult({
            total: Number(submittedResult.totalQuestions ?? assignedAttempt.questions.length),
            answered: Number(submittedResult.correct ?? 0) + Number(submittedResult.incorrect ?? 0),
            marked: Object.values(marked).filter(Boolean).length,
            notAnswered: Number(submittedResult.unanswered ?? 0),
            correct: Number(submittedResult.correct ?? 0),
            incorrect: Number(submittedResult.incorrect ?? 0),
            score: Number(submittedResult.score ?? 0),
            maxScore: Number(submittedResult.totalMarks ?? assignedAttempt.attempt.totalMarks),
            duration: Number(submittedResult.duration ?? getAssignedElapsedSeconds(assignedAttempt.attempt.startedAt)),
          })
          const reviewRequestId = ++reviewRequestIdRef.current
          setAssignedReviewLoaded(false)
          setAssignedReviewError('')
          void testsAPI.getReview(submittedResult._id).then(review => {
            if (reviewRequestId !== reviewRequestIdRef.current) return
            if (!Array.isArray(review.questions) || review.questions.length === 0) {
              throw new Error('No question review is available for this submitted test.')
            }
            setQuestions(review.questions.map(normalizeQuestion))
            setAnswers(review.result.answers || {})
            setAssignedResult(review.result)
            setAssignedReviewLoaded(true)
            setResult({
              total: Number(review.result.totalQuestions ?? review.questions.length),
              answered: Number(review.result.correct ?? 0) + Number(review.result.incorrect ?? 0),
              marked: Object.values(marked).filter(Boolean).length,
              notAnswered: Number(review.result.unanswered ?? 0),
              correct: Number(review.result.correct ?? 0),
              incorrect: Number(review.result.incorrect ?? 0),
              score: Number(review.result.score ?? 0),
              maxScore: Number(review.result.totalMarks ?? assignedAttempt.attempt.totalMarks),
              duration: Number(review.result.duration ?? getAssignedElapsedSeconds(assignedAttempt.attempt.startedAt)),
            })
          }).catch(reviewError => {
            if (reviewRequestId !== reviewRequestIdRef.current) return
            console.error('Failed to load assigned test review:', reviewError)
            setAssignedReviewError(reviewError instanceof Error ? reviewError.message : 'Question-by-question review is temporarily unavailable.')
          })
        }
        questionTimingFinalizedRef.current = true
        setSubmitted(true)
        sessionStorage.removeItem(`cet_assigned_marked_${assignedAttempt.attempt._id}`)
        sessionStorage.removeItem(`cet_assigned_question_${assignedAttempt.attempt._id}`)
        sessionStorage.removeItem(questionTimeStorageKey)
        void Promise.resolve().then(() => onAssignedSubmitted?.()).catch(refreshError => {
          console.error('Failed to refresh assigned tests after submission:', refreshError)
        })
        if (document.fullscreenElement && document.exitFullscreen) {
          void document.exitFullscreen().catch(fullscreenError => {
            console.error('Failed to exit fullscreen after test submission:', fullscreenError)
          })
        }
        if (submittedResult) {
          setConfirmationId(`CONF-${Date.now()}-${Math.random().toString(36).slice(2, 11).toUpperCase()}`)
          setShowSuccessPage(true)
        }
      } catch (error) {
        console.error('Failed to submit assigned mock test:', error)
        resumeQuestionTimer()
        if (autoExpirySubmitStartedRef.current) setExpiryNoticeVisible(false)
        setSubmitError(error instanceof Error ? error.message : 'Your test could not be submitted. Please try again.')
        setShowSubmitConfirm(true)
      } finally {
        setIsSubmitting(false)
      }
      return
    }

    const resultData = calculateResult()
    setResult(resultData)
    
    // Calculate percentile (simple implementation based on score percentage)
    const percentile = resultData.maxScore > 0 ? ((resultData.score / resultData.maxScore) * 100) : 0
    
    const isMhtCet = !examName?.toLowerCase().includes('jee') && !examName?.toLowerCase().includes('neet')
    const subjectWiseMap = new Map<string, { correct: number, total: number, marks: number, maxMarks: number }>()
    questions.forEach(q => {
      const subjectName = q.subject || 'General'
      const selected = Number(answers[q._id])
      const correctIndex = Number(q.correctIndex ?? 0)
      const marks = Number(q.marks ?? 0)
      const negativeMarks = isMhtCet ? 0 : Number(q.negativeMarks ?? 0)
      const existing = subjectWiseMap.get(subjectName) || { correct: 0, total: 0, marks: 0, maxMarks: 0 }
      existing.total += 1
      existing.maxMarks += marks
      if (answers[q._id] !== undefined && selected === correctIndex) {
        existing.correct += 1
        existing.marks += marks
      } else if (answers[q._id] !== undefined) {
        existing.marks = Math.max(0, existing.marks - negativeMarks)
      }
      subjectWiseMap.set(subjectName, existing)
    })
    const subjectWisePayload = Array.from(subjectWiseMap.entries()).map(([subject, data]) => ({
      subject: subject || 'General',
      score: data.marks,
      maxScore: data.maxMarks,
      percentage: data.maxMarks > 0 ? (data.marks / data.maxMarks) * 100 : 0
    })).filter(s => s.maxScore > 0)
    
    // Save test result to backend
    try {
      const submissionStorageKey = `cet_submission_${mockTestId || examName || 'practice-test'}`
      let submissionKey = sessionStorage.getItem(submissionStorageKey)
      if (!submissionKey) {
        submissionKey = crypto.randomUUID()
        sessionStorage.setItem(submissionStorageKey, submissionKey)
      }
      const savedResult = await testsAPI.submitResult({
        testName: examName,
        mockTestId,
        submissionKey,
        subject: 'Mock Test',
        score: resultData.score,
        totalMarks: resultData.maxScore,
        percentile: percentile,
        duration: resultData.duration,
        subjectWiseScores: subjectWisePayload,
        answers: answers,
        questionTimeSpent,
        questionIds: questions.map(question => question._id),
        correct: resultData.correct,
        incorrect: resultData.incorrect,
        unanswered: resultData.notAnswered,
        totalQuestions: resultData.total,
      })
      questionTimingFinalizedRef.current = true
      sessionStorage.removeItem(submissionStorageKey)
      sessionStorage.removeItem(questionTimeStorageKey)
      setSavedResultId(savedResult._id)
      setSubmitted(true)

      // Keep the in-progress state until the server confirms the submission.
      localStorage.removeItem('cet_exam_state')
      localStorage.removeItem('cet_exam_owner_id')
      localStorage.removeItem('cet_exam_current_index')
      localStorage.removeItem('cet_exam_answers')
      localStorage.removeItem('cet_exam_marked')
      clearQuestionOrder()
      localStorage.removeItem('cet_exam_time_remaining')
      localStorage.removeItem('cet_exam_duration_minutes')
      localStorage.removeItem('cet_exam_name')
      localStorage.removeItem('cet_exam_time_elapsed')
      localStorage.removeItem('cet_inProgressTest')

      setResult({
        total: Number(savedResult.totalQuestions ?? resultData.total),
        answered: Number(savedResult.correct ?? resultData.correct) + Number(savedResult.incorrect ?? resultData.incorrect),
        marked: resultData.marked,
        notAnswered: Number(savedResult.unanswered ?? resultData.notAnswered),
        correct: Number(savedResult.correct ?? resultData.correct),
        incorrect: Number(savedResult.incorrect ?? resultData.incorrect),
        score: Number(savedResult.score ?? resultData.score),
        maxScore: Number(savedResult.totalMarks ?? resultData.maxScore),
        duration: Number(savedResult.duration ?? resultData.duration),
      })
      loadSubmittedReview(savedResult._id)
      onResultSaved?.(savedResult)
    } catch (error) {
      console.error('Failed to save test result:', error)
      resumeQuestionTimer()
      setResult(null)
      setSubmitted(false)
      setSubmitError(error instanceof Error ? error.message : 'Your test could not be submitted. Please try again.')
      setIsSubmitting(false)
      // Re-open the confirm modal so the user can see the error and retry
      setShowSubmitConfirm(true)
      return
    }
    
    // Exit fullscreen when test is submitted
    if (document.fullscreenElement && document.exitFullscreen) {
      void document.exitFullscreen().catch(fullscreenError => {
        console.error('Failed to exit fullscreen after test submission:', fullscreenError)
      })
    }
    
    const newConfirmationId = `CONF-${Date.now()}-${Math.random().toString(36).slice(2, 11).toUpperCase()}`
    setConfirmationId(newConfirmationId)
    setShowSuccessPage(true)
    setIsSubmitting(false)
  }

  const submitTestRef = useRef(submitTest)
  useEffect(() => {
    submitTestRef.current = submitTest
  })

  const handleAssignedSaveError = useCallback((error: unknown) => {
    if (!(error instanceof ApiResponseError) || error.status !== 410) return false
    if (!autoExpirySubmitStartedRef.current) {
      autoExpirySubmitStartedRef.current = true
      setExpiryNoticeVisible(true)
      void submitTestRef.current()
    }
    return true
  }, [])

  const handleViewResults = () => {
    setShowSuccessPage(false)
    setShowResultPage(true)
  }

  const handleRetakeExam = () => {
    // Reset all state for retake
    autoExpirySubmitStartedRef.current = false
    reviewRequestIdRef.current += 1
    setExpiryNoticeVisible(false)
    setAnswers({})
    questionTimeSpentRef.current = {}
    activeQuestionTimerRef.current = null
    questionTimingFinalizedRef.current = false
    sessionStorage.removeItem(questionTimeStorageKey)
    setMarked({})
    setVisitedQuestionIds(new Set())
    setReviewQuestionsLoaded(false)
    setReviewQuestionsError('')
    setTimeRemaining(durationMinutes * 60)
    setTimeElapsed(0)
    setSubmitted(false)
    setResult(null)
    setShowSuccessPage(false)
    setShowResultPage(false)
    setCurrentIndex(0)
    setConfirmationId('')
    clearQuestionOrder()
  }

  // Load questions from the live backend only. No demo/mock fallback is allowed in production.
  useEffect(() => {
    if (assignedAttempt) {
      setQuestions(assignedAttempt.questions.map(normalizeQuestion))
      setLoading(false)
      return
    }

    let cancelled = false
    const load = async () => {
      setLoading(true)
      setError(null)

      try {
        console.log('Loading questions from API...')
        if (reviewMode && !reviewResultId) {
          throw new Error('This result is not available for review.')
        }
        const mockTest = !reviewMode && mockTestId
          ? await mockTestsAPI.getById(mockTestId)
          : null
        const configuredQuestionIds = mockTest
          ? Array.isArray(mockTest.questionIds) ? mockTest.questionIds.map(String) : []
          : JSON.parse(questionIdsKey) as string[]
        if (mockTest && configuredQuestionIds.length === 0) {
          throw new Error('This mock test has no questions configured. Contact the administrator.')
        }
        const data = reviewMode
          ? (await testsAPI.getReview(reviewResultId as string)).questions
          : await questionsAPI.getAll({
            isActive: true,
            ...(configuredQuestionIds.length ? { ids: configuredQuestionIds } : {}),
          })
        console.log('Questions loaded from API:', data.length)

        if (!Array.isArray(data) || data.length === 0) {
          throw new Error('No live questions are available for this test right now.')
        }
        const normalizedQuestions = data.map(normalizeQuestion)
        if (reviewMode) {
          if (!cancelled) {
            setQuestions(normalizedQuestions)
            setReviewQuestionsLoaded(true)
          }
        } else {
          let nextQuestions: Question[]
          if (configuredQuestionIds.length > 0) {
            nextQuestions = selectConfiguredQuestions(configuredQuestionIds, normalizedQuestions)
          } else {
            const questionsById = new Map(normalizedQuestions.map(question => [question._id, question]))
            const savedQuestionIds = loadQuestionOrder()
            const orderedQuestions = savedQuestionIds
              .map(questionId => questionsById.get(questionId))
              .filter((question): question is Question => Boolean(question))
            const configuredCount = Number.isFinite(questionCount) && questionCount && questionCount > 0
              ? questionCount
              : normalizedQuestions.length
            nextQuestions = (orderedQuestions.length > 0 ? orderedQuestions : shuffleQuestionsBySubject(normalizedQuestions))
              .slice(0, configuredCount)
          }

          if (!cancelled) {
            setQuestions(nextQuestions)
            saveQuestionOrder(nextQuestions)
          }
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Unable to load the live test questions.'
        console.error('Failed to load questions from API:', e)
        if (!cancelled) {
          setError(message)
          setQuestions([])
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    const timeout = setTimeout(() => {
      load().catch(err => {
        console.error('Error in load questions:', err)
        if (!cancelled) {
          setError('Unable to load the live test questions.')
          setQuestions([])
          setLoading(false)
        }
      })
    }, 100)

    return () => {
      cancelled = true
      clearTimeout(timeout)
    }
  }, [assignedAttempt, mockTestId, questionCount, questionIdsKey, reviewMode, reviewResultId])


  // Timer — pauses automatically when fullscreen/focus warning is active
  useEffect(() => {
    if (loading || submitted) return
    const timer = setInterval(() => {
      if (assignedAttempt) {
        const elapsed = getAssignedElapsedSeconds(assignedAttempt.attempt.startedAt)
        const untilExpiry = Math.ceil((Date.parse(assignedAttempt.assignment.endDateTime) - Date.now()) / 1000)
        setTimeElapsed(elapsed)
        setTimeRemaining(Math.max(0, Math.min(assignedAttempt.assignment.duration * 60 - elapsed, untilExpiry)))
        return
      }
      if (timerPaused) return // Do not tick while warning modal is shown
      setTimeRemaining(t => {
        if (t > 0) {
          setTimeElapsed(e => e + 1)
          return t - 1
        }
        clearInterval(timer)
        return 0
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [assignedAttempt, loading, submitted, timerPaused])

  useEffect(() => {
    if (!assignedAttempt || !onAssignedSave || submitted) return
    let cancelled = false
    const save = async () => {
      try {
        await onAssignedSave(answers, getAssignedElapsedSeconds(assignedAttempt.attempt.startedAt), captureQuestionTimeSpent())
        if (!cancelled) setAssignedSaveError(null)
      } catch (saveError) {
        if (!handleAssignedSaveError(saveError) && !cancelled) {
          setAssignedSaveError(`Progress could not be saved. Check your connection and retry. ${saveError instanceof Error ? saveError.message : 'Please try again.'}`)
        }
      }
    }
    const timeout = window.setTimeout(() => { void save() }, 450)
    return () => {
      cancelled = true
      window.clearTimeout(timeout)
    }
  }, [answers, assignedAttempt, onAssignedSave, submitted, handleAssignedSaveError])

  useEffect(() => {
    if (!assignedAttempt || !onAssignedSave || submitted) return
    const save = () => {
      void onAssignedSave(answers, getAssignedElapsedSeconds(assignedAttempt.attempt.startedAt), captureQuestionTimeSpent()).catch(saveError => {
        if (!handleAssignedSaveError(saveError)) {
          setAssignedSaveError(`Progress could not be saved. Check your connection and retry. ${saveError instanceof Error ? saveError.message : 'Please try again.'}`)
        }
      })
    }
    const onHidden = () => {
      if (document.visibilityState === 'hidden') save()
    }
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      save()
      event.preventDefault()
      event.returnValue = ''
    }
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [answers, assignedAttempt, onAssignedSave, submitted, handleAssignedSaveError])

  useEffect(() => {
    if (reviewMode || loading || submitted || isSubmitting || timeRemaining > 0 || autoExpirySubmitStartedRef.current) return
    autoExpirySubmitStartedRef.current = true
    if (assignedMode) setExpiryNoticeVisible(true)
    void submitTestRef.current()
  }, [assignedMode, isSubmitting, loading, reviewMode, submitted, timeRemaining])

  const formatTime = (seconds: number) => {
    try {
      const h = Math.floor(seconds / 3600)
      const m = Math.floor((seconds % 3600) / 60)
      const s = seconds % 60
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    } catch (err) {
      console.error('Error in formatTime:', err)
      return '00:00:00'
    }
  }

  const currentQuestion = questions[currentIndex]

  const selectOption = (index: number) => {
    if (isReviewMode || !currentQuestion) return
    setAnswers(prev => ({ ...prev, [currentQuestion._id]: index }))
  }

  const toggleMarked = () => {
    if (isReviewMode || !currentQuestion) return
    setMarked(prev => ({ ...prev, [currentQuestion._id]: !prev[currentQuestion._id] }))
  }

  const isCurrentMarked = currentQuestion ? marked[currentQuestion._id] : false

  const openLightbox = (imageUrl: string) => {
    setLightboxImage(imageUrl)
    setLightboxOpen(true)
  }

  const closeLightbox = () => {
    setLightboxOpen(false)
    setLightboxImage(null)
  }

  const getQuestionState = (index: number) => {
    try {
      const q = questions[index]
      if (!q) return 'unvisited'
      const isAnswered = answers[q._id] !== undefined
      const isMarked = Boolean(marked[q._id])
      if (assignedMode && isAnswered && isMarked) return 'answered-marked'
      if (isAnswered) return 'answered'
      if (isMarked) return 'marked'
      if (index === currentIndex) return assignedMode ? 'not-answered' : 'current'
      return visitedQuestionIds.has(q._id) ? 'not-answered' : 'unvisited'
    } catch (err) {
      console.error('Error in getQuestionState:', err)
      return 'unvisited'
    }
  }

  // All hooks must be called at the top before any conditional returns
  // Calculate subject-wise scores with useMemo to prevent recalculation
  const subjectWiseScores = useMemo(() => {
    if (!showResultPage || !result) return []
    
    const subjectWiseMap = new Map<string, { correct: number; total: number; marks: number; maxMarks: number }>()
    
    const isMhtCet = !examName?.toLowerCase().includes('jee') && !examName?.toLowerCase().includes('neet')
    questions.forEach(q => {
      const subjectName = q.subject?.trim() || 'General'
      const selected = Number(answers[q._id])
      const correctIndex = Number(q.correctIndex ?? 0)
      const marks = Number(q.marks ?? 0)
      const negativeMarks = isMhtCet ? 0 : Number(q.negativeMarks ?? 0)
      const existing = subjectWiseMap.get(subjectName) || { correct: 0, total: 0, marks: 0, maxMarks: 0 }
      
      existing.total += 1
      existing.maxMarks += marks
      
      if (answers[q._id] !== undefined && selected === correctIndex) {
        existing.correct += 1
        existing.marks += marks
      } else if (answers[q._id] !== undefined) {
        existing.marks = Math.max(0, existing.marks - negativeMarks)
      }
      
      subjectWiseMap.set(subjectName, existing)
    })

    return Array.from(subjectWiseMap.entries()).map(([subject, data]) => ({
      subject: subject || 'General',
      score: data.marks,
      maxScore: data.maxMarks,
      percentage: data.maxMarks > 0 ? (data.marks / data.maxMarks) * 100 : 0
    })).filter(s => s.maxScore > 0) // Only show subjects with questions
  }, [showResultPage, result, questions, answers, examName])

  // Conditional returns after all hooks are called
  if (error) {
    return (
      <div style={{ 
        position: 'fixed', 
        inset: 0, 
        background: 'var(--color-surface)',
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center', 
        zIndex: 99999
      }}>
        <div style={{ textAlign: 'center', padding: '40px' }}>
          <h2 style={{ fontSize: '24px', color: 'var(--color-error)', marginBottom: '16px' }}>Something went wrong</h2>
          <p style={{ color: 'var(--color-text-primary)', marginBottom: '24px' }}>{error}</p>
          <button onClick={onClose} style={{ padding: '12px 24px', background: 'var(--color-primary)', color: 'var(--color-on-primary)', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>
            Go Back
          </button>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div style={{ 
        position: 'fixed', 
        top: 0, 
        left: 0, 
        right: 0, 
        bottom: 0, 
        background: 'var(--color-surface)',
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center', 
        zIndex: 99999,
        width: '100vw',
        height: '100vh'
      }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ 
            width: '80px', 
            height: '80px', 
            border: '4px solid var(--color-border)',
            borderTopColor: 'var(--color-primary)',
            borderRadius: '50%', 
            animation: 'spin 1s linear infinite',
            margin: '0 auto 24px'
          }} />
          <div style={{ fontSize: '20px', fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: '8px' }}>Loading Test Questions...</div>
          <p style={{ fontSize: '14px', color: 'var(--color-text-primary)' }}>Please wait while we prepare your test</p>
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      </div>
    )
  }

  if (questions.length === 0 && !(showResultPage && result)) {
    return (
      <div style={{ 
        position: 'fixed', 
        inset: 0, 
        background: 'var(--color-surface)',
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center', 
        zIndex: 99999,
        minHeight: '100vh'
      }}>
        <div style={{ textAlign: 'center', padding: '40px', maxWidth: '500px' }}>
          <span className="material-symbols-outlined" style={{ fontSize: '80px', color: 'var(--color-error)', marginBottom: '24px', display: 'block' }}>error</span>
          <h2 style={{ fontSize: '28px', fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: '12px' }}>Unable to Load Test</h2>
          <p style={{ fontSize: '16px', color: 'var(--color-text-primary)', marginBottom: '32px', lineHeight: 1.6 }}>No questions available at the moment. Please check your internet connection and try again.</p>
          <button 
            onClick={onClose}
            style={{ 
              padding: '14px 32px', 
              background: 'var(--color-primary)',
              color: 'var(--color-on-primary)',
              border: 'none', 
              borderRadius: '12px', 
              fontSize: '16px', 
              fontWeight: 600, 
              cursor: 'pointer',
              boxShadow: '0 4px 12px rgba(var(--color-primary-rgb), 0.3)'
            }}
          >
            Go Back
          </button>
        </div>
      </div>
    )
  }

  if (isSubmitting) {
    return (
      <SubmissionAnimation
        message={autoExpirySubmitStartedRef.current
          ? 'Your assigned time is over. Submitting your test...'
          : 'Submitting your answers...'}
      />
    )
  }

  if (assignedAttempt && submitted && showResultPage && result && assignedResult) {
    const percentage = result.maxScore > 0 ? (result.score / result.maxScore) * 100 : 0
    const hasPassed = percentage >= 50
    const strengths = subjectWiseScores.filter(subject => subject.percentage >= 70).map(subject => subject.subject)
    const weaknesses = subjectWiseScores.filter(subject => subject.percentage < 50).map(subject => subject.subject)
    const aiFeedback = percentage >= 80
      ? 'Excellent performance! You have demonstrated strong understanding across multiple subjects. Keep up the great work!'
      : percentage >= 60
        ? 'Good performance! You have a solid foundation. Focus on improving your weak areas to achieve better scores.'
        : percentage >= 50
          ? 'You have passed the exam. Review the topics you found challenging to improve further.'
          : 'Review the fundamentals and keep practicing the topics you found challenging.'
    const analyticsGridContent = assignedReviewLoaded ? (
      <div className="test-qgrid-card" style={{ marginBottom: '24px' }}>
        <div className="test-qgrid-header">
          <div>
            <h2 className="test-qgrid-title">Question-by-Question Analytics</h2>
            <p className="test-qgrid-sub">Click any box to view the detailed question and solution.</p>
          </div>
          <div className="test-qlegend">
            <div className="test-ql-item"><span className="test-ql-box test-ql-box--correct" /><span>Correct</span></div>
            <div className="test-ql-item"><span className="test-ql-box test-ql-box--incorrect" /><span>Incorrect</span></div>
            <div className="test-ql-item"><span className="test-ql-box test-ql-box--unattempted" /><span>Unattempted</span></div>
            <div className="test-ql-item"><span className="test-ql-box test-ql-box--review" /><span>Review</span></div>
          </div>
        </div>
        <div className="test-qgrid">
          {questions.map((question, index) => {
            const state = getQuestionResultState(index)
            return (
              <button
                key={question._id || index}
                className={`test-q-box test-q-box--${state}`}
                onClick={() => {
                  setCurrentIndex(index)
                  setShowResultPage(false)
                }}
                title={`Q${index + 1}: ${state}`}
              >
                {index + 1}
              </button>
            )
          })}
        </div>
      </div>
    ) : assignedReviewError ? (
      <p role="alert" style={{ color: 'var(--color-error)' }}>
        Your score is available, but question review could not be loaded: {assignedReviewError}
      </p>
    ) : (
      <p role="status">Loading question review...</p>
    )
    return (
      <>
        <ExamResultDashboard
          onClose={onClose}
          onRetakeExam={() => onAssignedRetake?.()}
          candidateName={user?.name || 'Student'}
          rollNumber={user?.mhcetId || 'N/A'}
          examName={examName}
          score={result.score}
          maxScore={result.maxScore}
          percentage={percentage}
          passMark={50}
          timeTaken={formatTime(result.duration)}
          correctAnswers={result.correct}
          wrongAnswers={result.incorrect}
          unansweredQuestions={result.notAnswered}
          subjectWiseScores={subjectWiseScores}
          strengths={strengths.length > 0 ? strengths : ['Need more practice']}
          weaknesses={weaknesses.length > 0 ? weaknesses : ['Overall improvement needed']}
          aiFeedback={aiFeedback}
          canRetake={Boolean(onAssignedRetake && (assignedAttempt.assignment.attemptLimit === null || (assignedAttempt.assignment.attemptsRemaining ?? 0) > 0) && Date.now() < Date.parse(assignedAttempt.assignment.endDateTime))}
          hasPassed={hasPassed}
          analyticsGrid={analyticsGridContent}
          questions={assignedReviewLoaded ? questions : []}
          answers={assignedReviewLoaded ? answers : {}}
          resultId={assignedResult?._id || savedResultId}
          onSelectQuestion={(index) => {
            setCurrentIndex(index)
            setShowResultPage(false)
          }}
        />
      </>
    )
  }

  if (assignedAttempt && submitted && showSuccessPage && assignedResult && result) {
    return (
      <ExamSuccessPage
        onClose={onClose}
        onViewDashboard={handleViewResults}
        examName={examName}
        candidateName={user?.name || 'Student'}
        rollNumber={user?.mhcetId || 'N/A'}
        submissionTime={assignedResult.attemptedAt || new Date().toLocaleString()}
        totalQuestions={result.total}
        attemptedQuestions={result.answered}
        unansweredQuestions={result.notAnswered}
        timeTaken={formatTime(result.duration)}
        confirmationId={confirmationId}
      />
    )
  }

  if (assignedAttempt && submitted) {
    return (
      <main className={`test-root${assignedMode ? ' test-root--assigned-exam' : ''}`}>
        <section className="test-result-card" style={{ margin: 'auto', textAlign: 'center' }}>
          <div className="test-success-animation" aria-hidden="true">✓</div>
          <h1>Mock test submitted</h1>
          <p>{assignedAttempt.assignment.mockTestName} · Attempt {assignedAttempt.attempt.attemptNumber}</p>
          <p>Your result will be available according to the assignment's result visibility settings.</p>
          <button className="test-submit-btn" type="button" onClick={onClose}>Back to assigned tests</button>
        </section>
      </main>
    )
  }

  if (showSuccessPage && result) {
    // Only show if we have user data
    if (!user) {
      return (
        <div style={{ 
          position: 'fixed', 
          inset: 0, 
          background: 'var(--color-surface)',
          display: 'flex', 
          alignItems: 'center', 
          justifyContent: 'center', 
          zIndex: 99999 
        }}>
          <div style={{ textAlign: 'center', padding: '40px' }}>
            <span className="material-symbols-outlined" style={{ fontSize: '60px', color: 'var(--color-error)', marginBottom: '20px', display: 'block' }}>error</span>
            <h2 style={{ fontSize: '24px', fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: '12px' }}>Unable to Load User Data</h2>
            <p style={{ color: 'var(--color-text-primary)', marginBottom: '24px' }}>Please check your connection and try again.</p>
            <button onClick={onClose} style={{ padding: '12px 24px', background: 'var(--color-primary)', color: 'var(--color-on-primary)', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>
              Go Back
            </button>
          </div>
        </div>
      )
    }

    return (
      <ExamSuccessPage
        onClose={onClose}
        onViewDashboard={handleViewResults}
        examName={examName}
        candidateName={user?.name || 'Student'}
        rollNumber={user?.mhcetId || 'N/A'}
        submissionTime={new Date().toLocaleString()}
        totalQuestions={result.total}
        attemptedQuestions={result.answered}
        unansweredQuestions={result.notAnswered}
        timeTaken={formatTime(result.duration)}
        confirmationId={confirmationId}
      />
    )
  }

  if (showResultPage && result) {
    const percentage = result.maxScore > 0 ? (result.score / result.maxScore) * 100 : 0
    const hasPassed = percentage >= 50 // Assuming 50% is pass mark

    // Identify strengths and weaknesses
    const strengths = subjectWiseScores
      .filter(s => s.percentage >= 70)
      .map(s => s.subject)
    
    const weaknesses = subjectWiseScores
      .filter(s => s.percentage < 50)
      .map(s => s.subject)

    // Generate AI feedback
    let aiFeedback = ''
    if (percentage >= 80) {
      aiFeedback = 'Excellent performance! You have demonstrated strong understanding across multiple subjects. Keep up the great work!'
    } else if (percentage >= 60) {
      aiFeedback = 'Good performance! You have a solid foundation. Focus on improving your weak areas to achieve better scores.'
    } else if (percentage >= 50) {
      aiFeedback = 'You have passed the exam. However, there is room for improvement. Review the topics you found challenging.'
    } else {
      aiFeedback = 'You did not meet the passing criteria. We recommend revisiting fundamental concepts and practicing more questions.'
    }

    const analyticsGridContent = (
      <div className="test-qgrid-card" style={{ marginBottom: '24px' }}>
        <div className="test-qgrid-header">
          <div>
            <h2 className="test-qgrid-title">Question-by-Question Analytics</h2>
            <p className="test-qgrid-sub">Click any box to view the detailed question and solution.</p>
          </div>
          <div className="test-qlegend">
            <div className="test-ql-item">
              <span className="test-ql-box test-ql-box--correct" />
              <span>Correct</span>
            </div>
            <div className="test-ql-item">
              <span className="test-ql-box test-ql-box--incorrect" />
              <span>Incorrect</span>
            </div>
            <div className="test-ql-item">
              <span className="test-ql-box test-ql-box--unattempted" />
              <span>Unattempted</span>
            </div>
            <div className="test-ql-item">
              <span className="test-ql-box test-ql-box--review" />
              <span>Review</span>
            </div>
          </div>
        </div>
        <div className="test-qgrid">
          {reviewQuestionsLoaded ? questions.map((q, i) => {
            const state = getQuestionResultState(i)
            return (
              <button
                key={q._id || i}
                className={`test-q-box test-q-box--${state}`}
                onClick={() => {
                  setCurrentIndex(i)
                  setShowResultPage(false)
                }}
                title={`Q${i + 1}: ${state}`}
              >
                {i + 1}
              </button>
            )
          }) : reviewQuestionsError ? (
            <div role="alert" style={{ gridColumn: '1 / -1' }}>
              <p>Question review could not be loaded: {reviewQuestionsError}</p>
              {savedResultId && (
                <button type="button" className="test-submit-btn" onClick={() => loadSubmittedReview(savedResultId)}>
                  Retry question review
                </button>
              )}
            </div>
          ) : (
            <p role="status" style={{ gridColumn: '1 / -1' }}>Loading question review...</p>
          )}
        </div>
      </div>
    )

    return (
      <ExamResultDashboard
        onClose={onClose}
        onBackToAnalysis={onBackToAnalysis}
        onRetakeExam={handleRetakeExam}
        candidateName={user?.name || 'Student'}
        rollNumber={user?.mhcetId || 'N/A'}
        examName={examName}
        score={result.score}
        maxScore={result.maxScore}
        percentage={percentage}
        passMark={50}
        timeTaken={formatTime(result.duration)}
        correctAnswers={result.correct}
        wrongAnswers={result.incorrect}
        unansweredQuestions={result.notAnswered}
        subjectWiseScores={subjectWiseScores}
        strengths={strengths.length > 0 ? strengths : ['Need more practice']}
        weaknesses={weaknesses.length > 0 ? weaknesses : ['Overall improvement needed']}
        aiFeedback={aiFeedback}
        canRetake={true}
        hasPassed={hasPassed}
        analyticsGrid={analyticsGridContent}
        questions={reviewQuestionsLoaded ? questions : []}
        answers={reviewQuestionsLoaded ? answers : {}}
        resultId={savedResultId}
        onSelectQuestion={(idx) => {
          setCurrentIndex(idx)
          setShowResultPage(false)
        }}
      />
    )
  }



  const handleBackAction = async () => {
    if (assignedAttempt) {
      if (submitted && assignedResult) {
        setShowResultPage(true)
        return
      }
      if (!assignedAttempt.assignment.allowResume || !assignedAttempt.assignment.allowBackNavigation
        || !window.confirm('Leave this test? Your progress will be saved and you can resume later.')) return
      try {
        if (!onAssignedSave) throw new Error('Progress saving is unavailable. Stay on this page and retry.')
        await onAssignedSave(answers, getAssignedElapsedSeconds(assignedAttempt.attempt.startedAt), captureQuestionTimeSpent())
        onClose()
      } catch (saveError) {
        if (!handleAssignedSaveError(saveError)) {
          setAssignedSaveError(`Progress could not be saved. Stay on this page and retry. ${saveError instanceof Error ? saveError.message : 'Please try again.'}`)
        }
      }
      return
    }
    if (reviewMode) {
      setShowResultPage(true)
    } else if (submitted) {
      onClose()
    } else {
      if (onBackRequest) {
        onBackRequest()
      } else {
        onClose()
      }
    }
  }

  const handleNext = () => {
    if (assignedAttempt) {
      if (currentIndex < questions.length - 1) setCurrentIndex(index => index + 1)
      return
    }
    const currentSubject = questions[currentIndex]?.subject || 'General'
    const nextIdx = questions.findIndex((q, i) => i > currentIndex && (q.subject || 'General') === currentSubject)
    if (nextIdx !== -1) {
      setCurrentIndex(nextIdx)
      return
    }

    // At the end of a section, continue from the first question in the next section.
    const nextSectionIdx = questions.findIndex((q, i) => i > currentIndex && (q.subject || 'General') !== currentSubject)
    if (nextSectionIdx !== -1) {
      setCurrentIndex(nextSectionIdx)
    }
  }

  const handlePrev = () => {
    if (assignedAttempt) {
      if (submitted || assignedAttempt.assignment.allowBackNavigation) setCurrentIndex(index => Math.max(0, index - 1))
      return
    }
    const currentSubject = questions[currentIndex]?.subject || 'General'
    let prevIdx = -1
    for (let i = currentIndex - 1; i >= 0; i--) {
      if ((questions[i].subject || 'General') === currentSubject) {
        prevIdx = i
        break
      }
    }
    if (prevIdx !== -1) setCurrentIndex(prevIdx)
  }

  return (
    <div className={`test-root${assignedMode ? ' test-root--assigned-exam' : ''}`}>
      {expiryNoticeVisible && (
        <div className="test-expiry-notice" role="status" aria-live="assertive">
          Your assigned time is over. Your test is submitting now.
        </div>
      )}
      <header className="test-header">
        <div className="test-header-left">
          <button className="test-back-btn" type="button" onClick={() => void handleBackAction()} disabled={Boolean(assignedAttempt && !assignedAttempt.assignment.allowResume)}>
            <span className="material-symbols-outlined">arrow_back</span>
          </button>
          <div className="test-brand"><img src="/logo.png" alt="" /></div>
          <div className="test-sep" />
          <h1 className="test-title">{examName}</h1>
          {questions.length > 0 && (!assignedAttempt || submitted || assignedAttempt.assignment.allowBackNavigation) && (
            <>
              <div className="test-sep" />
              <select 
                className="test-subject-select"
                value={questions[currentIndex]?.subject || 'General'}
                onChange={(e) => {
                  const subject = e.target.value
                  const firstIndex = questions.findIndex(q => (q.subject || 'General') === subject)
                  if (firstIndex !== -1) setCurrentIndex(firstIndex)
                }}
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  border: '1px solid var(--color-border)',
                  background: 'var(--color-surface)',
                  fontSize: '14px',
                  fontWeight: 500,
                  color: 'var(--color-text-primary)',
                  outline: 'none',
                  cursor: 'pointer'
                }}
              >
                {Array.from(new Set(questions.map(q => q.subject || 'General'))).map(sub => (
                  <option key={sub} value={sub}>{sub}</option>
                ))}
              </select>
            </>
          )}
        </div>
        <div className="test-header-right">
          <button
            type="button"
            className="test-palette-toggle-btn"
            onClick={() => setMobilePaletteOpen(prev => !prev)}
            aria-label="Toggle Question Palette"
          >
            <span className="material-symbols-outlined">grid_view</span>
            <span className="test-palette-toggle-text">Palette</span>
            <span className="test-palette-badge">{currentIndex + 1}/{questions.length}</span>
          </button>
          <div className="test-timer" style={timerPaused ? { borderColor: assignedMode ? 'var(--color-error)' : 'var(--color-primary)', background: assignedMode ? 'rgba(var(--color-error-rgb), 0.1)' : 'rgba(var(--color-primary-rgb), 0.1)', color: assignedMode ? 'var(--color-error)' : 'var(--color-primary)' } : {}}>
            <span className="material-symbols-outlined">{timerPaused ? 'timer_off' : 'timer'}</span>
            <span className="test-timer-text">
              {isReviewMode ? 'Review Mode' : formatTime(timeRemaining)}
            </span>
            {timerPaused && !isReviewMode && (
              <span style={{
                fontSize: '10px', fontWeight: 800, letterSpacing: '0.06em',
                background: assignedMode ? 'var(--color-error)' : 'var(--color-primary)', color: 'var(--color-on-primary)', padding: '2px 6px',
                borderRadius: '4px', animation: 'timerPausePulse 1.4s ease-in-out infinite'
              }}>PAUSED</span>
            )}
          </div>
          <style>{`@keyframes timerPausePulse { 0%,100%{opacity:1} 50%{opacity:0.45} }`}</style>
          {isReviewMode ? (
            <button className="test-submit-btn test-submit-btn--primary" onClick={() => setShowResultPage(true)}>Back to Analysis</button>
          ) : assignedAttempt ? (
            assignedAttempt.assignment.allowResume && assignedAttempt.assignment.allowBackNavigation
              ? <button className="test-submit-btn test-submit-btn--exit" onClick={() => void handleBackAction()}>Exit</button>
              : null
          ) : (
            <button className="test-submit-btn test-submit-btn--exit" onClick={() => void handleBackAction()}>Exit</button>
          )}
        </div>
      </header>
      {assignedSaveError && <p role="alert" style={{ color: 'var(--color-error)', margin: '8px 32px 0' }}>{assignedSaveError}</p>}
      {integrityEventError && <p role="alert" style={{ color: 'var(--color-error)', margin: '8px 32px 0' }}>{integrityEventError}</p>}

      <main className="test-main">
        <section className="test-question-area">
          {currentQuestion && (
            <>
              <div className="test-question-header">
                <div className="test-q-meta">
                  <span className="test-q-number">{currentIndex + 1}</span>
                  <div>
                    <p className="test-q-topic">{currentQuestion.subject} • {currentQuestion.topic}</p>
                    <p className="test-q-marks">
                      +{currentQuestion.marks} Marks • {Number(currentQuestion.negativeMarks || 0) === 0 ? 'No Negative Marking' : `-${currentQuestion.negativeMarks} Negative`}
                      {assignedAttempt && ` · Total ${assignedAttempt.attempt.totalMarks} · Attempt ${assignedAttempt.attempt.attemptNumber}`}
                    </p>
                  </div>
                </div>
                <button className="test-report-btn" onClick={() => { setShowReportModal(true); setReportSuccess(false); setReportType(''); setReportNote('') }}>
                  <span className="material-symbols-outlined">report</span>
                  Report Error
                </button>
              </div>

              <div className="test-question-body">
                <div className="test-question-text">
                  <RichQuestionContent content={currentQuestion.text} />
                </div>

                {currentQuestion.imageUrl && (
                  <div className="test-question-image-wrap">
                    <img
                      className="test-question-image"
                      src={currentQuestion.imageUrl}
                      alt={currentQuestion.imageAltText || 'Question prompt'}
                      onClick={() => openLightbox(currentQuestion.imageUrl!)}
                      style={{ cursor: 'pointer' }}
                    />
                    <p className="test-image-hint">
                      <span className="material-symbols-outlined" aria-hidden="true">zoom_in</span>
                      Click image to enlarge
                    </p>
                  </div>
                )}

                <div className="test-options">
                  {currentQuestion.options.map((opt, i) => {
                    const selectedIndex = Number(answers[currentQuestion._id])
                    const correctIndex = Number(currentQuestion.correctIndex ?? 0)
                    const isSelected = selectedIndex === i
                    const isCorrect = i === correctIndex
                    
                    let optionClass = ''
                    if (isReviewMode) {
                      if (isCorrect) optionClass = 'test-option--correct-review'
                      else if (isSelected && !isCorrect) optionClass = 'test-option--incorrect-review'
                    } else if (isSelected) {
                      optionClass = 'test-option--active'
                    }

                    return (
                      <button
                        key={i}
                        type="button"
                        className={`test-option ${optionClass}`}
                        disabled={isReviewMode}
                        onClick={() => !isReviewMode && selectOption(i)}
                      >
                        <div className="test-option-letter">
                          <span className={`test-option-circle ${isSelected ? 'test-option-circle--active' : ''}`}>{String.fromCharCode(65 + i)}</span>
                          <span className="test-option-text"><RichQuestionContent content={opt} /></span>
                        </div>
                        {isReviewMode && isCorrect && <span className="material-symbols-outlined test-option-check" style={{color: 'var(--color-success)'}}>check_circle</span>}
                        {isReviewMode && isSelected && !isCorrect && <span className="material-symbols-outlined test-option-check" style={{color: 'var(--color-error)'}}>cancel</span>}
                        {!isReviewMode && isSelected && <span className="material-symbols-outlined test-option-check">check_circle</span>}
                      </button>
                    )
                  })}
                </div>

                {isReviewMode && (
                  <div className="test-review-explanation" style={{ marginTop: '32px', padding: '24px', background: 'var(--color-surface)', borderRadius: '12px', border: '1px solid var(--color-border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '10px' }}>
                      <h3 style={{ fontSize: '16px', fontWeight: 600, color: 'var(--color-text-primary)', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span className="material-symbols-outlined" style={{ color: 'var(--color-primary)' }}>info</span>
                        Detailed Solution & Review
                      </h3>
                      <button
                        onClick={async () => {
                          const qKey = currentQuestion._id || currentQuestion.text.slice(0, 30)
                          const userAns = answers[currentQuestion._id] !== undefined ? Number(answers[currentQuestion._id]) : null
                          setLoadingAiSolution(prev => ({ ...prev, [qKey]: true }))
                          try {
                            const exp = await generateQuestionExplanation({
                              questionId: currentQuestion._id,
                              text: currentQuestion.text,
                              options: currentQuestion.options,
                              correctIndex: currentQuestion.correctIndex,
                              userAnswerIndex: userAns,
                              subject: currentQuestion.subject,
                              chapter: currentQuestion.chapter,
                              topic: currentQuestion.topic,
                              existingSolution: currentQuestion.solution,
                            })
                            setAiSolutions(prev => ({ ...prev, [qKey]: exp }))
                          } catch (e) {
                            console.error(e)
                          } finally {
                            setLoadingAiSolution(prev => ({ ...prev, [qKey]: false }))
                          }
                        }}
                        disabled={loadingAiSolution[currentQuestion._id || currentQuestion.text.slice(0, 30)]}
                        style={{
                          background: 'linear-gradient(135deg, var(--color-primary) 0%, var(--color-primary-hover) 100%)',
                          color: 'var(--color-on-primary)',
                          border: 'none',
                          padding: '7px 14px',
                          borderRadius: '8px',
                          fontSize: '12.5px',
                          fontWeight: 600,
                          cursor: loadingAiSolution[currentQuestion._id || currentQuestion.text.slice(0, 30)] ? 'wait' : 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          boxShadow: '0 2px 4px rgba(var(--color-primary-rgb), 0.2)',
                        }}
                      >
                        <span className={`material-symbols-outlined ${loadingAiSolution[currentQuestion._id || currentQuestion.text.slice(0, 30)] ? 'spin' : ''}`} style={{ fontSize: '16px' }}>
                          {loadingAiSolution[currentQuestion._id || currentQuestion.text.slice(0, 30)] ? 'sync' : 'auto_awesome'}
                        </span>
                        {loadingAiSolution[currentQuestion._id || currentQuestion.text.slice(0, 30)] ? 'Generating AI Solution...' : '✨ Explain with AI'}
                      </button>
                    </div>

                    <div style={{ marginBottom: '20px', display: 'flex', gap: '32px' }}>
                      <div>
                        <span style={{ fontSize: '13px', color: 'var(--color-text-primary)', display: 'block', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>Your Answer</span>
                        <span style={{ fontSize: '16px', fontWeight: 600, color: Number(answers[currentQuestion._id]) === Number(currentQuestion.correctIndex ?? 0) ? 'var(--color-success)' : (answers[currentQuestion._id] !== undefined ? 'var(--color-error)' : 'var(--color-text-primary)') }}>
                          {answers[currentQuestion._id] !== undefined ? `Option ${String.fromCharCode(65 + Number(answers[currentQuestion._id]))}` : 'Not Attempted'}
                        </span>
                      </div>
                      <div>
                        <span style={{ fontSize: '13px', color: 'var(--color-text-primary)', display: 'block', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>Correct Answer</span>
                        <span style={{ fontSize: '16px', fontWeight: 600, color: 'var(--color-success)' }}>
                          Option {String.fromCharCode(65 + Number(currentQuestion.correctIndex ?? 0))}
                        </span>
                      </div>
                    </div>

                    {/* Author Solution */}
                    {currentQuestion.solution ? (
                      <div style={{ fontSize: '15px', lineHeight: '1.7', color: 'var(--color-text-primary)', borderTop: '1px solid var(--color-border)', paddingTop: '16px', marginBottom: '14px' }}>
                        <b style={{ color: 'var(--color-primary)', fontSize: '13px', display: 'block', marginBottom: '6px' }}>Reference Explanation:</b>
                        <FormattedSolution content={currentQuestion.solution} />
                      </div>
                    ) : (
                      <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: '16px', marginBottom: '14px' }}>
                        <p style={{ color: 'var(--color-text-primary)', fontStyle: 'italic', margin: 0, fontSize: '14px' }}>
                          Click "✨ Explain with AI" above to generate a full step-by-step mathematical derivation for this question.
                        </p>
                      </div>
                    )}

                    {/* AI Deep Solution */}
                    {aiSolutions[currentQuestion._id || currentQuestion.text.slice(0, 30)] && (
                      <div style={{ background: 'var(--color-surface)', border: '1.5px solid var(--color-border)', borderRadius: '10px', padding: '18px', marginTop: '16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--color-primary)', fontWeight: 700, fontSize: '13.5px', marginBottom: '12px' }}>
                          <span className="material-symbols-outlined" style={{ fontSize: '18px', color: 'var(--color-primary)' }}>auto_awesome</span>
                          GPT-4o Step-by-Step Mathematical Derivation & Concept Breakdown
                        </div>
                        <FormattedSolution content={aiSolutions[currentQuestion._id || currentQuestion.text.slice(0, 30)]} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        {mobilePaletteOpen && (
          <div
            className="test-palette-backdrop"
            onClick={() => setMobilePaletteOpen(false)}
            aria-hidden="true"
          />
        )}

        <aside className={`test-sidebar${mobilePaletteOpen ? ' test-sidebar--mobile-open' : ''}`}>
          <div className="test-palette">
            <div className="test-palette-header">
              <div className="test-palette-header-row">
                <h4 className="test-palette-title">Question Palette</h4>
                <button
                  type="button"
                  className="test-palette-close-btn"
                  onClick={() => setMobilePaletteOpen(false)}
                  aria-label="Close question palette"
                >
                  <span className="material-symbols-outlined">close</span>
                </button>
              </div>
              <div className="test-legend">
                <div className="test-legend-item"><span className="test-legend-dot test-legend-dot--answered" /> Answered</div>
                <div className="test-legend-item"><span className="test-legend-dot test-legend-dot--marked" /> Marked</div>
                <div className="test-legend-item"><span className="test-legend-dot test-legend-dot--not-answered" /> Not Answered</div>
                {assignedMode && <div className="test-legend-item"><span className="test-legend-dot test-legend-dot--answered-marked" /> Answered &amp; Marked</div>}
                <div className="test-legend-item"><span className="test-legend-dot test-legend-dot--unvisited" /> Unvisited</div>
              </div>
            </div>
            <div className="test-palette-grid">
              {questions.map((q, i) => ({ q, i }))
                .filter(({ q }) => assignedAttempt || (q.subject || 'General') === (questions[currentIndex]?.subject || 'General'))
                .map(({ i }) => (
                  <button
                    type="button"
                    key={i}
                    className={`test-palette-item test-palette-item--${getQuestionState(i)}${i === currentIndex ? ' test-palette-item--current' : ''}`}
                    disabled={Boolean(assignedAttempt && !submitted && !assignedAttempt.assignment.allowBackNavigation && i < currentIndex)}
                    onClick={() => {
                      if (assignedAttempt && !submitted && !assignedAttempt.assignment.allowBackNavigation && i < currentIndex) return
                      setCurrentIndex(i)
                      setMobilePaletteOpen(false)
                    }}
                  >
                    {i + 1}
                  </button>
              ))}
            </div>
          </div>
        </aside>
      </main>

      {lightboxOpen && lightboxImage && (
        <div className="test-lightbox" onClick={closeLightbox}>
          <div className="test-lightbox-content" onClick={(e) => e.stopPropagation()}>
            <button className="test-lightbox-close" onClick={closeLightbox}>
              <span className="material-symbols-outlined">close</span>
            </button>
            <img
              className="test-lightbox-image"
              src={lightboxImage}
              alt="Enlarged question image"
            />
          </div>
        </div>
      )}

      {showSubmitConfirm && (
        <div className="test-submit-confirm-overlay" role="dialog" aria-modal="true" aria-labelledby="test-submit-confirm-title">
          <div className="test-submit-confirm-modal">
            <span className="material-symbols-outlined test-submit-confirm-icon">task_alt</span>
            <h2 id="test-submit-confirm-title">Submit Test?</h2>
            <p>
              You have answered {Object.keys(answers).filter(id => questions.some(question => question._id === id)).length} of {questions.length} questions.
            </p>
            <p className="test-submit-confirm-warning">Once submitted, you cannot change your answers.</p>
            {submitError && (
              <p role="alert" style={{ color: 'var(--color-error)', fontSize: '14px', marginTop: '8px', marginBottom: '4px' }}>
                {submitError}
              </p>
            )}
            <div className="test-submit-confirm-actions">
              <button type="button" onClick={() => setShowSubmitConfirm(false)} disabled={isSubmitting}>
                Go Back
              </button>
              <button type="button" onClick={() => { setShowSubmitConfirm(false); void submitTest() }} disabled={isSubmitting}>
                {isSubmitting ? 'Submitting...' : submitError ? 'Retry Submission' : 'Submit Test'}
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="test-footer">
        <div className="test-footer-left">
          <button
            className="test-nav-btn test-nav-btn--prev"
            onClick={handlePrev}
            disabled={currentIndex === 0 || Boolean(assignedAttempt && !submitted && !assignedAttempt.assignment.allowBackNavigation)}
          >
            <span className="material-symbols-outlined">chevron_left</span>
            <span className="btn-label-desktop">Previous</span>
            <span className="btn-label-mobile">Prev</span>
          </button>
          {!isReviewMode && (
            <button
              className={`test-nav-btn test-nav-btn--mark ${isCurrentMarked ? 'test-nav-btn--mark-active' : ''}`}
              onClick={toggleMarked}
            >
              <span className="material-symbols-outlined">{isCurrentMarked ? 'bookmark' : 'bookmark_add'}</span>
              <span className="btn-label-desktop">{isCurrentMarked ? 'Marked for Review' : 'Mark for Review'}</span>
              <span className="btn-label-mobile">{isCurrentMarked ? 'Marked' : 'Mark'}</span>
            </button>
          )}
        </div>
        <div className="test-footer-right">
          {!isReviewMode && (
            <button className="test-action-btn test-action-btn--clear" onClick={() => {
              if (currentQuestion) {
                setAnswers(prev => {
                  const newAnswers = {...prev}
                  delete newAnswers[currentQuestion._id]
                  return newAnswers
                })
              }
            }}>
              <span className="btn-label-desktop">Clear Response</span>
              <span className="btn-label-mobile">Clear</span>
            </button>
          )}
          <button className="test-action-btn test-action-btn--save" onClick={handleNext}>
            <span className="btn-label-desktop">{isReviewMode ? 'Next Question' : 'Save & Next'}</span>
            <span className="btn-label-mobile">{isReviewMode ? 'Next' : 'Next'}</span>
            <span className="material-symbols-outlined">chevron_right</span>
          </button>
          {!isReviewMode && (
            <button className="test-action-btn test-action-btn--submit" onClick={() => setShowSubmitConfirm(true)} disabled={isSubmitting}>
              <span className="btn-label-desktop">Submit Test</span>
              <span className="btn-label-mobile">Submit</span>
            </button>
          )}
        </div>
      </footer>

      {/* ── Fullscreen / Focus-loss warning modal ───────────────────────── */}
      <FullscreenWarningModal
        warningType={warningType}
        fullscreenSupported={fullscreenSupported}
        onRequestFullscreen={requestFullscreen}
        onDismissFocusWarning={dismissFocusWarning}
        onExitExam={handleBackAction}
        timerContinues={assignedMode}
      />

      {/* ── Report Error Modal ─────────────────────────────────── */}
      {showReportModal && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 9999,
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px',
        }} onClick={() => setShowReportModal(false)}>
          <div style={{
            background: 'var(--color-surface)', borderRadius: '16px', padding: '28px', maxWidth: '440px', width: '100%',
            boxShadow: '0 24px 48px -12px rgba(0,0,0,0.25)', animation: 'slideUp 0.2s ease-out',
          }} onClick={e => e.stopPropagation()}>
            {reportSuccess ? (
              <div style={{ textAlign: 'center', padding: '20px 0' }}>
                <span className="material-symbols-outlined" style={{ fontSize: '48px', color: 'var(--color-success)', marginBottom: '12px' }}>check_circle</span>
                <h3 style={{ margin: '0 0 8px', fontSize: '20px', color: 'var(--color-text-primary)' }}>Report Submitted!</h3>
                <p style={{ margin: '0 0 20px', color: 'var(--color-text-primary)', fontSize: '14px' }}>
                  Thank you for reporting. Our team will review Q{currentIndex + 1} and correct it if needed.
                </p>
                <button onClick={() => setShowReportModal(false)} style={{
                  padding: '10px 24px', borderRadius: '8px', background: 'var(--color-primary)', color: 'var(--color-on-primary)',
                  border: 'none', fontWeight: 600, fontSize: '14px', cursor: 'pointer'
                }}>Close</button>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                  <h3 style={{ margin: 0, fontSize: '18px', color: 'var(--color-text-primary)', fontWeight: 700 }}>
                    <span className="material-symbols-outlined" style={{ fontSize: '22px', verticalAlign: 'middle', marginRight: '8px', color: 'var(--color-error)' }}>report</span>
                    Report Issue — Q{currentIndex + 1}
                  </h3>
                  <button onClick={() => setShowReportModal(false)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--color-text-primary)' }}>
                    <span className="material-symbols-outlined">close</span>
                  </button>
                </div>
                <p style={{ margin: '0 0 16px', color: 'var(--color-text-primary)', fontSize: '13.5px' }}>
                  Select the type of issue you found with this question:
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '16px' }}>
                  {[
                    { value: 'incorrect_answer', label: 'Incorrect answer key', icon: '❌' },
                    { value: 'math_error', label: 'Math/formula formatting error', icon: '📐' },
                    { value: 'typo', label: 'Typo or unclear wording', icon: '✏️' },
                    { value: 'duplicate', label: 'Duplicate / repeated question', icon: '📋' },
                    { value: 'other', label: 'Other issue', icon: '💬' },
                  ].map(opt => (
                    <label key={opt.value} style={{
                      display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 14px',
                      borderRadius: '8px', cursor: 'pointer', fontSize: '14px',
                      border: reportType === opt.value ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                      background: reportType === opt.value ? 'var(--color-surface)' : 'var(--color-surface)',
                      fontWeight: reportType === opt.value ? 600 : 400,
                      transition: 'all 0.1s ease',
                    }}>
                      <input type="radio" name="reportType" value={opt.value}
                        checked={reportType === opt.value}
                        onChange={e => setReportType(e.target.value)}
                        style={{ display: 'none' }}
                      />
                      <span style={{ fontSize: '16px' }}>{opt.icon}</span>
                      {opt.label}
                    </label>
                  ))}
                </div>
                <textarea
                  placeholder="Optional: Add more details about the issue..."
                  value={reportNote}
                  onChange={e => setReportNote(e.target.value)}
                  rows={2}
                  style={{
                    width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--color-border)',
                    fontSize: '13.5px', resize: 'vertical', fontFamily: 'inherit', marginBottom: '16px',
                    outline: 'none', boxSizing: 'border-box',
                  }}
                />
                <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                  <button onClick={() => setShowReportModal(false)} style={{
                    padding: '9px 18px', borderRadius: '8px', background: 'var(--color-surface)', color: 'var(--color-text-primary)',
                    border: '1px solid var(--color-border)', fontWeight: 600, fontSize: '13.5px', cursor: 'pointer'
                  }}>Cancel</button>
                  <button
                    disabled={!reportType}
                    onClick={() => {
                      console.log('Error Report:', { questionId: currentQuestion?._id, questionIndex: currentIndex + 1, type: reportType, note: reportNote })
                      setReportSuccess(true)
                    }}
                    style={{
                      padding: '9px 18px', borderRadius: '8px',
                      background: reportType ? 'var(--color-primary)' : 'var(--color-text-primary)', color: 'var(--color-on-primary)',
                      border: 'none', fontWeight: 600, fontSize: '13.5px',
                      cursor: reportType ? 'pointer' : 'not-allowed', opacity: reportType ? 1 : 0.7,
                    }}
                  >Submit Report</button>
                </div>
              </>
            )}
          </div>
          <style>{`@keyframes slideUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }`}</style>
        </div>
      )}
    </div>
  )
}
