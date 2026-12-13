import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  ArrowDownToLine,
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  CircleAlert,
  Clock3,
  FileText,
  FlaskConical,
  GraduationCap,
  Lightbulb,
  ListChecks,
  LoaderCircle,
  Share2,
  Sparkles,
  Target,
  Timer,
  Trophy,
  X,
} from 'lucide-react'
import type { MobileNavigationProps, Page } from './Sidebar'
import FormattedSolution from './FormattedSolution'
import RichQuestionContent from './RichQuestionContent'
import {
  session,
  testsAPI,
  type AuthUser,
  type Question,
  type TestResult,
} from '../lib/api'
import {
  generateQuestionExplanation,
  generateResultAnalytics,
  type AIAnalyticsData,
} from '../lib/openrouter'
import '../analysis.css'

interface AnalysisProps extends MobileNavigationProps {
  onNavigate?: (page: Page) => void
}

type AnalysisTab = 'overview' | 'subjects' | 'coach' | 'questions' | 'solutions'
type QuestionFilter = 'all' | 'correct' | 'incorrect' | 'unattempted'

interface ReviewedQuestion {
  question: Question
  index: number
  answer: number | null
  status: Exclude<QuestionFilter, 'all'>
  marksAwarded: number
}

const TABS: Array<{ id: AnalysisTab; label: string; icon: typeof Target }> = [
  { id: 'overview', label: 'Overview', icon: Target },
  { id: 'subjects', label: 'Subject analysis', icon: GraduationCap },
  { id: 'coach', label: 'AI diagnostic coach', icon: Sparkles },
  { id: 'questions', label: 'Question analysis', icon: ListChecks },
  { id: 'solutions', label: 'Step-by-step solutions', icon: BookOpen },
]

const asNumber = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const formatDuration = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'Unavailable'
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const remainingSeconds = total % 60
  if (hours) return `${hours}h ${minutes}m`
  if (minutes) return `${minutes}m ${remainingSeconds}s`
  return `${remainingSeconds}s`
}

const formatDate = (value?: string) => {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Submission date unavailable'
  return new Date(value).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

const getAnswer = (answers: TestResult['answers'], question: Question): number | null => {
  const value = answers?.[question._id]
  if (value === undefined || value === null) return null
  const answer = Number(value)
  return Number.isInteger(answer) && answer >= 0 && answer < question.options.length ? answer : null
}

const questionStatus = (question: Question, answer: number | null): ReviewedQuestion['status'] => {
  if (answer === null) return 'unattempted'
  return answer === Number(question.correctIndex) ? 'correct' : 'incorrect'
}

export default function Analysis({ onNavigate, mobileNavOpen, onOpenMobileNav }: AnalysisProps) {
  const user = session.get<AuthUser>()
  const [results, setResults] = useState<TestResult[]>([])
  const [selectedResultId, setSelectedResultId] = useState('')
  const [questions, setQuestions] = useState<Question[]>([])
  const [loadingResults, setLoadingResults] = useState(true)
  const [loadingReview, setLoadingReview] = useState(false)
  const [reviewLoaded, setReviewLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [reviewError, setReviewError] = useState('')
  const [activeTab, setActiveTab] = useState<AnalysisTab>('overview')
  const [animatedScore, setAnimatedScore] = useState(0)
  const [selectedSubject, setSelectedSubject] = useState('')
  const [questionFilter, setQuestionFilter] = useState<QuestionFilter>('all')
  const [expandedQuestions, setExpandedQuestions] = useState<Set<number>>(() => new Set())
  const [aiAnalytics, setAiAnalytics] = useState<AIAnalyticsData | null>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [bookletLoading, setBookletLoading] = useState(false)
  const [actionMessage, setActionMessage] = useState('')
  const [actionError, setActionError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [reviewReloadKey, setReviewReloadKey] = useState(0)
  const [aiSolutions, setAiSolutions] = useState<Record<string, string>>({})
  const [aiQuestionLoading, setAiQuestionLoading] = useState<Record<string, boolean>>({})
  const [aiQuestionErrors, setAiQuestionErrors] = useState<Record<string, string>>({})

  const result = results.find(item => item._id === selectedResultId) ?? null
  const score = asNumber(result?.score)
  const maxScore = asNumber(result?.totalMarks)
  const percentage = maxScore > 0 ? Math.max(0, Math.min(100, (score / maxScore) * 100)) : 0
  const animatedPercentage = maxScore > 0 ? Math.max(0, Math.min(100, (animatedScore / maxScore) * 100)) : 0

  const reviewedQuestions = useMemo<ReviewedQuestion[]>(() => questions.map((question, index) => {
    const answer = getAnswer(result?.answers, question)
    const status = questionStatus(question, answer)
    const marksAwarded = status === 'correct'
      ? asNumber(question.marks)
      : status === 'incorrect'
        ? -asNumber(question.negativeMarks)
        : 0
    return { question, index, answer, status, marksAwarded }
  }), [questions, result?.answers])

  const derivedCorrect = reviewedQuestions.filter(item => item.status === 'correct').length
  const derivedIncorrect = reviewedQuestions.filter(item => item.status === 'incorrect').length
  const derivedUnattempted = reviewedQuestions.filter(item => item.status === 'unattempted').length
  const correctCount = result?.correct != null ? asNumber(result.correct) : reviewLoaded ? derivedCorrect : null
  const incorrectCount = result?.incorrect != null ? asNumber(result.incorrect) : reviewLoaded ? derivedIncorrect : null
  const attempted = correctCount !== null && incorrectCount !== null ? correctCount + incorrectCount : null
  const unattempted = result?.unanswered != null ? asNumber(result.unanswered) : reviewLoaded ? derivedUnattempted : null
  const totalQuestions = asNumber(result?.totalQuestions) || questions.length
  const accuracy = attempted !== null && attempted > 0 && correctCount !== null
    ? (correctCount / attempted) * 100
    : null

  const subjectStats = useMemo(() => {
    const groups = new Map<string, {
      attempted: number
      correct: number
      incorrect: number
      marks: number
      maxMarks: number
      questions: number
    }>()
    for (const item of reviewedQuestions) {
      const name = item.question.subject?.trim() || 'Unclassified'
      const group = groups.get(name) || { attempted: 0, correct: 0, incorrect: 0, marks: 0, maxMarks: 0, questions: 0 }
      group.questions += 1
      group.maxMarks += asNumber(item.question.marks)
      if (item.status !== 'unattempted') group.attempted += 1
      if (item.status === 'correct') group.correct += 1
      if (item.status === 'incorrect') group.incorrect += 1
      group.marks += item.marksAwarded
      groups.set(name, group)
    }

    const recordedScores = result?.subjectWiseScores || []
    const names = new Set([...recordedScores.map(item => item.subject), ...groups.keys()])
    return [...names].map(subject => {
      const recorded = recordedScores.find(item => item.subject === subject)
      const group = groups.get(subject)
      const subjectScore = recorded ? asNumber(recorded.score) : asNumber(group?.marks)
      const subjectMax = recorded ? asNumber(recorded.maxScore) : asNumber(group?.maxMarks)
      const accuracyRate = group && group.attempted > 0 ? (group.correct / group.attempted) * 100 : null
      const scoreRate = recorded && Number.isFinite(Number(recorded.percentage))
        ? asNumber(recorded.percentage)
        : subjectMax > 0 ? (subjectScore / subjectMax) * 100 : 0
      return {
        subject,
        score: subjectScore,
        maxScore: subjectMax,
        percentage: Math.max(0, Math.min(100, scoreRate)),
        attempted: group?.attempted ?? null,
        correct: group?.correct ?? null,
        incorrect: group?.incorrect ?? null,
        accuracy: accuracyRate,
      }
    }).sort((a, b) => b.percentage - a.percentage)
  }, [reviewedQuestions, result?.subjectWiseScores])

  const chapterStats = useMemo(() => {
    const groups = new Map<string, {
      subject: string
      attempted: number
      correct: number
      incorrect: number
      marks: number
      maxMarks: number
    }>()
    for (const item of reviewedQuestions) {
      const chapter = item.question.chapter?.trim() || 'Chapter not classified'
      const subject = item.question.subject?.trim() || 'Unclassified'
      const key = `${subject}::${chapter}`
      const group = groups.get(key) || { subject, attempted: 0, correct: 0, incorrect: 0, marks: 0, maxMarks: 0 }
      if (item.status !== 'unattempted') group.attempted += 1
      if (item.status === 'correct') group.correct += 1
      if (item.status === 'incorrect') group.incorrect += 1
      group.marks += item.marksAwarded
      group.maxMarks += asNumber(item.question.marks)
      groups.set(key, group)
    }
    return [...groups.entries()].map(([key, group]) => ({
      key,
      chapter: key.slice(key.indexOf('::') + 2),
      ...group,
      accuracy: group.attempted ? (group.correct / group.attempted) * 100 : null,
      percentage: group.maxMarks > 0 ? (group.marks / group.maxMarks) * 100 : 0,
    })).sort((a, b) => {
      if (a.accuracy === null) return b.accuracy === null ? 0 : 1
      if (b.accuracy === null) return -1
      return a.accuracy - b.accuracy
    })
  }, [reviewedQuestions])

  const filteredQuestions = useMemo(
    () => questionFilter === 'all'
      ? reviewedQuestions
      : reviewedQuestions.filter(item => item.status === questionFilter),
    [reviewedQuestions, questionFilter],
  )

  useEffect(() => {
    let frame = 0
    const start = performance.now()
    setAnimatedScore(0)
    const animate = (now: number) => {
      const progress = Math.min((now - start) / 850, 1)
      const eased = 1 - Math.pow(1 - progress, 3)
      setAnimatedScore(Math.round(score * eased))
      if (progress < 1) frame = requestAnimationFrame(animate)
    }
    frame = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(frame)
  }, [score, selectedResultId])

  useEffect(() => {
    let active = true
    setLoadingResults(true)
    setLoadError('')
    testsAPI.getMyResults()
      .then(items => {
        if (!active) return
        if (!Array.isArray(items)) throw new Error('The result history response was incomplete.')
        const sorted = [...items].sort((a, b) => Date.parse(b.attemptedAt) - Date.parse(a.attemptedAt))
        setResults(sorted)
        setSelectedResultId(current => sorted.some(item => item._id === current) ? current : sorted[0]?._id || '')
      })
      .catch(error => {
        if (active) setLoadError(error instanceof Error ? error.message : 'Unable to load your results.')
      })
      .finally(() => {
        if (active) setLoadingResults(false)
      })
    return () => { active = false }
  }, [reloadKey])

  useEffect(() => {
    if (!selectedResultId) {
      setQuestions([])
      setReviewLoaded(false)
      setReviewError('')
      setLoadingReview(false)
      return
    }
    let active = true
    setQuestions([])
    setReviewLoaded(false)
    setReviewError('')
    setAiAnalytics(null)
    setAiLoading(false)
    setAiError('')
    setAiSolutions({})
    setAiQuestionLoading({})
    setAiQuestionErrors({})
    setExpandedQuestions(new Set())
    setQuestionFilter('all')
    setSelectedSubject('')
    setActionMessage('')
    setActionError('')
    setLoadingReview(true)
    testsAPI.getReview(selectedResultId)
      .then(review => {
        if (!active) return
        if (review.result._id !== selectedResultId) {
          throw new Error('The returned review does not match the selected result.')
        }
        setQuestions(Array.isArray(review.questions) ? review.questions : [])
        setReviewLoaded(true)
        setResults(previous => previous.map(item => item._id === selectedResultId ? review.result : item))
      })
      .catch(error => {
        if (active) setReviewError(error instanceof Error ? error.message : 'Unable to load the question review.')
      })
      .finally(() => {
        if (active) setLoadingReview(false)
      })
    return () => { active = false }
  }, [selectedResultId, reviewReloadKey])

  const requestAiAnalysis = async () => {
    if (!result) return
    const analyzedResultId = result._id
    setAiLoading(true)
    setAiError('')
    try {
      const data = await generateResultAnalytics({
        testId: result._id,
        examName: result.testName,
        score,
        maxScore,
        percentage,
        timeTaken: formatDuration(asNumber(result.duration)),
        correctAnswers: correctCount ?? 0,
        wrongAnswers: incorrectCount ?? 0,
        unansweredQuestions: unattempted ?? 0,
        subjectWiseScores: subjectStats.map(({ subject, score: subjectScore, maxScore: subjectMax, percentage: subjectPercentage }) => ({
          subject,
          score: subjectScore,
          maxScore: subjectMax,
          percentage: subjectPercentage,
        })),
      })
      if (selectedResultId === analyzedResultId) setAiAnalytics(data)
    } catch (error) {
      if (selectedResultId === analyzedResultId) {
        setAiError(error instanceof Error ? error.message : 'AI analysis is unavailable. Please try again.')
      }
    } finally {
      setAiLoading(false)
    }
  }

  const downloadBooklet = async () => {
    if (!result || bookletLoading) return
    setBookletLoading(true)
    setActionMessage('')
    setActionError('')
    try {
      const review = await testsAPI.getReview(result._id)
      if (review.result._id !== result._id) throw new Error('The returned review does not match this result.')
      if (!review.questions.length) throw new Error('There are no questions available for this result yet.')
      const { downloadSolutionsBookletPdf } = await import('../lib/solutionsBookletPdfDocument')
      await downloadSolutionsBookletPdf({
        testName: result.testName,
        testId: result.mockTestId || result._id,
        candidateName: user?.name || 'Student',
        rollNumber: user?.mhcetId || '',
        result: review.result,
        questions: review.questions,
      })
      setActionMessage('Your solutions booklet has been downloaded.')
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The booklet could not be generated. Please try again.')
    } finally {
      setBookletLoading(false)
    }
  }

  const shareResult = async () => {
    if (!result) return
    setActionMessage('')
    setActionError('')
    const recordedPercentile = asNumber(result.percentile)
    const summary = [
      `CET NOVA result: ${result.testName}`,
      `Score: ${score} / ${maxScore} (${percentage.toFixed(1)}%)`,
      ...(recordedPercentile > 0 ? [`Recorded percentile: ${recordedPercentile.toFixed(2)}`] : []),
    ].join('\n')
    try {
      if (navigator.share) {
        await navigator.share({ title: 'My CET NOVA result', text: summary, url: window.location.href })
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summary)
      } else {
        throw new Error('Sharing is not supported by this browser.')
      }
      setActionMessage('Result summary shared.')
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setActionError(error instanceof Error ? error.message : 'The result could not be shared.')
    }
  }

  const requestQuestionExplanation = async (question: Question, answer: number | null) => {
    const key = question._id
    const resultId = selectedResultId
    setAiQuestionLoading(previous => ({ ...previous, [key]: true }))
    setAiQuestionErrors(previous => ({ ...previous, [key]: '' }))
    try {
      const explanation = await generateQuestionExplanation({
        questionId: question._id,
        text: question.text,
        options: question.options,
        correctIndex: Number(question.correctIndex),
        userAnswerIndex: answer,
        subject: question.subject,
        chapter: question.chapter,
        topic: question.topic,
        existingSolution: question.solution,
      })
      if (selectedResultId === resultId) setAiSolutions(previous => ({ ...previous, [key]: explanation }))
    } catch (error) {
      if (selectedResultId === resultId) {
        setAiQuestionErrors(previous => ({
          ...previous,
          [key]: error instanceof Error ? error.message : 'AI explanation is unavailable. Please try again.',
        }))
      }
    } finally {
      setAiQuestionLoading(previous => ({ ...previous, [key]: false }))
    }
  }

  const toggleQuestion = (index: number) => {
    setExpandedQuestions(previous => {
      const next = new Set(previous)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  const renderQuestionCards = (expandByDefault = false) => (
    <div className="analysis-question-list">
      {filteredQuestions.map(item => {
        const { question, index, answer, status, marksAwarded } = item
        const expanded = expandByDefault || expandedQuestions.has(index)
        return (
          <article className={`analysis-question analysis-question--${status}`} key={question._id || index}>
            <button
              type="button"
              className="analysis-question-summary"
              aria-expanded={expanded}
              onClick={() => toggleQuestion(index)}
            >
              <span className="analysis-question-number">Q{index + 1}</span>
              <span className="analysis-question-label">
                <strong>{question.subject || 'Unclassified subject'}</strong>
                <small>{question.chapter || 'Chapter not classified'}{question.difficulty ? ` · ${question.difficulty}` : ''}</small>
              </span>
              <span className={`analysis-status analysis-status--${status}`}>
                {status === 'correct' ? <Check size={14} /> : status === 'incorrect' ? <X size={14} /> : <CircleAlert size={14} />}
                {status === 'unattempted' ? 'Unattempted' : status === 'correct' ? 'Correct' : 'Incorrect'}
              </span>
              <span className="analysis-question-marks">{marksAwarded > 0 ? '+' : ''}{marksAwarded} marks</span>
              <ChevronDown className={`analysis-question-chevron${expanded ? ' is-open' : ''}`} size={18} />
            </button>
            {expanded && (
              <div className="analysis-question-detail">
                <div className="analysis-question-prompt"><RichQuestionContent content={question.text} /></div>
                {question.imageUrl && (
                  <img className="analysis-question-image" src={question.imageUrl} alt={question.imageAltText || 'Question illustration'} />
                )}
                <div className="analysis-options">
                  {question.options.map((option, optionIndex) => {
                    const correct = optionIndex === Number(question.correctIndex)
                    const selected = answer === optionIndex
                    return (
                      <div className={`analysis-option${correct ? ' is-correct' : selected ? ' is-selected' : ''}`} key={optionIndex}>
                        <span className="analysis-option-letter">{String.fromCharCode(65 + optionIndex)}</span>
                        <span className="analysis-option-content"><RichQuestionContent content={option} /></span>
                        <span className="analysis-option-note">
                          {correct ? 'Correct answer' : selected ? 'Your answer' : ''}
                        </span>
                      </div>
                    )
                  })}
                </div>
                <div className="analysis-answer-row">
                  <span><small>Your answer</small><strong>{answer === null ? 'Not attempted' : `Option ${String.fromCharCode(65 + answer)}`}</strong></span>
                  <span><small>Correct answer</small><strong>Option {String.fromCharCode(65 + Number(question.correctIndex))}</strong></span>
                  <span><small>Marks awarded</small><strong>{marksAwarded > 0 ? '+' : ''}{marksAwarded}</strong></span>
                </div>
                {question.solution && (
                  <section className="analysis-reference-solution">
                    <h4>Reference solution</h4>
                    <FormattedSolution content={question.solution} />
                  </section>
                )}
                {aiSolutions[question._id] ? (
                  <section className="analysis-ai-solution">
                    <h4><Sparkles size={14} /> AI step-by-step explanation</h4>
                    <FormattedSolution content={aiSolutions[question._id]} />
                  </section>
                ) : (
                  <div className="analysis-question-ai-action">
                    <button
                      type="button"
                      className="analysis-button"
                      disabled={Boolean(aiQuestionLoading[question._id])}
                      onClick={() => void requestQuestionExplanation(question, answer)}
                    >
                      {aiQuestionLoading[question._id] ? <LoaderCircle size={15} className="analysis-spin" /> : <Sparkles size={15} />}
                      {aiQuestionLoading[question._id] ? 'Generating explanation…' : 'Get AI step-by-step explanation'}
                    </button>
                    {aiQuestionErrors[question._id] && <span role="alert">{aiQuestionErrors[question._id]}</span>}
                  </div>
                )}
              </div>
            )}
          </article>
        )
      })}
    </div>
  )

  const questionFilters: Array<{ id: QuestionFilter; label: string; count: number }> = [
    { id: 'all', label: 'All questions', count: reviewedQuestions.length },
    { id: 'correct', label: 'Correct', count: reviewedQuestions.filter(item => item.status === 'correct').length },
    { id: 'incorrect', label: 'Incorrect', count: reviewedQuestions.filter(item => item.status === 'incorrect').length },
    { id: 'unattempted', label: 'Unattempted', count: reviewedQuestions.filter(item => item.status === 'unattempted').length },
  ]

  return (
    <div className="analysis-page">
      <header className="analysis-header">
        <button
          type="button"
          className="analysis-menu-button"
          onClick={onOpenMobileNav}
          aria-label="Open navigation menu"
          aria-expanded={mobileNavOpen}
          aria-controls="student-navigation-drawer"
        >
          <span className="material-symbols-outlined">menu</span>
        </button>
        <a className="analysis-brand" href="/" onClick={event => {
          event.preventDefault()
          onNavigate?.('landing')
        }}>
          <img src="/logo.png" alt="CET NOVA" />
          <span>CET NOVA</span>
        </a>
        <nav className="analysis-breadcrumb" aria-label="Breadcrumb">
          <button type="button" onClick={() => onNavigate?.('dashboard')}>Dashboard</button>
          <span>/</span>
          <button type="button" onClick={() => onNavigate?.('results')}>My Results</button>
          <span>/</span>
          <strong>Test Analysis</strong>
        </nav>
        <div className="analysis-header-actions">
          <button type="button" className="analysis-button analysis-button--quiet" onClick={() => onNavigate?.('results')}>
            <ArrowLeft size={16} /> Back to results
          </button>
          <button type="button" className="analysis-button analysis-button--quiet analysis-print" onClick={() => window.print()}>
            <FileText size={16} /> Print / Save PDF
          </button>
          {user?.name && <span className="analysis-student-chip">{user.name}</span>}
        </div>
      </header>

      <main className="analysis-main">
        {loadingResults ? (
          <section className="analysis-loading" aria-label="Loading test results" aria-busy="true">
            <div className="analysis-skeleton analysis-skeleton--title" />
            <div className="analysis-skeleton analysis-skeleton--hero" />
            <div className="analysis-skeleton-grid">
              {[1, 2, 3, 4].map(item => <div className="analysis-skeleton analysis-skeleton--card" key={item} />)}
            </div>
          </section>
        ) : loadError ? (
          <section className="analysis-empty analysis-error" role="alert">
            <CircleAlert size={30} />
            <h1>We couldn’t load your results</h1>
            <p>{loadError}</p>
            <button type="button" className="analysis-button analysis-button--primary" onClick={() => setReloadKey(key => key + 1)}>Try again</button>
          </section>
        ) : !result ? (
          <section className="analysis-empty">
            <span className="analysis-empty-icon"><GraduationCap size={27} /></span>
            <h1>Your analysis will appear here</h1>
            <p>Complete a test to see your score, subject performance, and question review.</p>
            <button type="button" className="analysis-button analysis-button--primary" onClick={() => onNavigate?.('mocktests')}>Explore tests</button>
          </section>
        ) : (
          <>
            <div className="analysis-page-intro">
              <div>
                <p className="analysis-eyebrow">INDIVIDUAL PERFORMANCE REPORT</p>
                <h1>{result.testName || 'Test analysis'}</h1>
                <p className="analysis-subtitle">
                  {result.subject || 'MHT-CET'} <span>·</span> Submitted {formatDate(result.attemptedAt)}
                  {user?.mhcetId ? <><span>·</span> Roll no. {user.mhcetId}</> : null}
                </p>
              </div>
              <label className="analysis-result-picker">
                <span>Result</span>
                <select value={selectedResultId} onChange={event => setSelectedResultId(event.target.value)} aria-label="Choose a test result">
                  {results.map(item => (
                    <option key={item._id} value={item._id}>
                      {item.testName} · {formatDate(item.attemptedAt)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <nav className="analysis-tabs" aria-label="Result analysis sections">
              {TABS.map(({ id, label, icon: Icon }) => (
                <button
                  type="button"
                  key={id}
                  className={`analysis-tab${activeTab === id ? ' is-active' : ''}`}
                  aria-current={activeTab === id ? 'page' : undefined}
                  onClick={() => setActiveTab(id)}
                >
                  <Icon size={16} aria-hidden="true" />
                  {label}
                  {id === 'questions' && totalQuestions > 0 ? <span>{totalQuestions}</span> : null}
                </button>
              ))}
            </nav>

            {reviewError && (
              <div className="analysis-review-warning" role="alert">
                <CircleAlert size={18} />
                <span>Score data is available, but question and chapter details could not be loaded: {reviewError}</span>
                <button type="button" onClick={() => setReviewReloadKey(key => key + 1)}>Retry</button>
              </div>
            )}

            {activeTab === 'overview' && (
              <section className="analysis-panel" aria-label="Performance overview">
                <div className="analysis-hero">
                  <div className="analysis-hero-copy">
                    <p className="analysis-eyebrow">PERFORMANCE REPORT</p>
                    <h2>{result.testName}</h2>
                    <div className="analysis-score-line">
                      <strong>{animatedScore}</strong>
                      <span>/ {maxScore}</span>
                    </div>
                    <p className="analysis-score-caption">Marks obtained · {percentage.toFixed(1)}% of total marks</p>
                    <div className="analysis-hero-badges">
                      <span className={`analysis-performance-badge${percentage >= 70 ? ' is-strong' : percentage >= 45 ? ' is-steady' : ' is-focus'}`}>
                        {percentage >= 70 ? 'Strong performance' : percentage >= 45 ? 'Building consistency' : 'Room to improve'}
                      </span>
                      {asNumber(result.percentile) > 0 && (
                        <span className="analysis-percentile">Recorded percentile <strong>{asNumber(result.percentile).toFixed(2)}</strong></span>
                      )}
                    </div>
                  </div>
                  <div className="analysis-score-ring" style={{ '--score-percent': `${animatedPercentage}%` } as CSSProperties} aria-label={`${percentage.toFixed(1)} percent score`}>
                    <div><strong>{animatedPercentage.toFixed(0)}<small>%</small></strong><span>Score rate</span></div>
                  </div>
                  <div className="analysis-hero-stats">
                    <div><span>Accuracy</span><strong>{accuracy === null ? '—' : `${accuracy.toFixed(1)}%`}</strong><small>of attempted questions</small></div>
                    <div><span>Attempted</span>                    <strong>{attempted ?? '—'}<small>{totalQuestions ? ` / ${totalQuestions}` : ''}</small></strong><small>questions answered</small></div>
                    <div><span>Correct</span><strong>{correctCount ?? '—'}</strong><small>verified correct answers</small></div>
                    <div><span>Time spent</span><strong>{formatDuration(asNumber(result.duration))}</strong><small>recorded exam duration</small></div>
                  </div>
                </div>

                <div className="analysis-metric-grid">
                  {[
                    { label: 'Total questions', value: totalQuestions || '—', note: unattempted === null ? 'In this examination' : `${unattempted} unattempted`, icon: ListChecks, tone: 'neutral' },
                    { label: 'Attempted', value: attempted ?? '—', note: 'Answered questions', icon: Target, tone: 'accent' },
                    { label: 'Correct', value: correctCount ?? '—', note: 'Accurate responses', icon: Check, tone: 'success' },
                    { label: 'Incorrect', value: incorrectCount ?? '—', note: 'Review these answers', icon: X, tone: 'error' },
                  ].map(({ label, value, note, icon: Icon, tone }) => (
                    <article className={`analysis-metric analysis-metric--${tone}`} key={label}>
                      <span className="analysis-metric-icon"><Icon size={18} /></span>
                      <span className="analysis-metric-label">{label}</span>
                      <strong>{value}</strong>
                      <small>{note}</small>
                    </article>
                  ))}
                </div>

                <div className="analysis-overview-grid">
                  <section className="analysis-card">
                    <div className="analysis-section-heading">
                      <div><p className="analysis-eyebrow">SUBJECT BREAKDOWN</p><h2>Performance by subject</h2></div>
                      <button type="button" className="analysis-text-link" onClick={() => setActiveTab('subjects')}>View details <ArrowDownToLine size={14} /></button>
                    </div>
                    {subjectStats.length ? (
                      <div className="analysis-subject-bars">
                        {subjectStats.map(subject => (
                          <div className="analysis-subject-bar" key={subject.subject}>
                            <div><strong>{subject.subject}</strong><span>{subject.score.toFixed(1)} / {subject.maxScore.toFixed(1)}</span></div>
                            <div className="analysis-progress"><span style={{ width: `${subject.percentage}%` }} /></div>
                            <small>{subject.percentage.toFixed(1)}% score rate{subject.accuracy !== null ? ` · ${subject.accuracy.toFixed(1)}% accuracy` : ''}</small>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="analysis-inline-empty">{loadingReview ? 'Loading subject breakdown…' : 'Subject-level results are not available for this attempt.'}</div>
                    )}
                  </section>

                  <section className="analysis-card analysis-pacing-card">
                    <div className="analysis-section-heading">
                      <div><p className="analysis-eyebrow">TIME & PACING</p><h2>Use of exam time</h2></div>
                      <span className="analysis-heading-icon"><Timer size={18} /></span>
                    </div>
                    <div className="analysis-pacing-total"><Clock3 size={18} /><span>Recorded time spent</span><strong>{formatDuration(asNumber(result.duration))}</strong></div>
                    <p>Question-level timestamps and subject-wise time distribution are not available for this result, so pacing averages are not estimated.</p>
                  </section>
                </div>

                <section className="analysis-card analysis-coach-preview">
                  <div className="analysis-coach-mark"><Sparkles size={19} /></div>
                  <div>
                    <p className="analysis-eyebrow">PERSONALIZED NEXT STEP</p>
                    <h2>Get a focused performance diagnosis</h2>
                    <p>Ask the AI Diagnostic Coach to interpret this attempt and suggest revision priorities.</p>
                  </div>
                  <button type="button" className="analysis-button analysis-button--primary" onClick={() => setActiveTab('coach')}>Open AI coach</button>
                </section>
              </section>
            )}

            {activeTab === 'subjects' && (
              <section className="analysis-panel">
                <div className="analysis-section-title">
                  <div><p className="analysis-eyebrow">SUBJECT MASTERY</p><h2>Understand your performance by subject</h2><p>Subject scores come from the saved test result. Question counts and accuracy are calculated from its authorized review.</p></div>
                </div>
                {subjectStats.length ? (
                  <div className="analysis-subject-grid">
                    {subjectStats.map(subject => (
                      <button
                        type="button"
                        key={subject.subject}
                        className={`analysis-subject-card${selectedSubject === subject.subject ? ' is-selected' : ''}`}
                        onClick={() => setSelectedSubject(subject.subject)}
                        aria-pressed={selectedSubject === subject.subject}
                      >
                        <span className="analysis-subject-card-icon"><FlaskConical size={18} /></span>
                        <span className="analysis-subject-card-name">{subject.subject}</span>
                        <strong>{subject.score.toFixed(1)}<small> / {subject.maxScore.toFixed(1)}</small></strong>
                        <span className="analysis-progress"><span style={{ width: `${subject.percentage}%` }} /></span>
                        <span className="analysis-subject-card-meta">{subject.percentage.toFixed(1)}% score rate · {subject.accuracy === null ? 'Accuracy unavailable' : `${subject.accuracy.toFixed(1)}% accuracy`}</span>
                        <span className="analysis-subject-card-counts">
                          {subject.attempted === null
                            ? 'Question breakdown unavailable'
                            : `${subject.attempted} attempted · ${subject.correct} correct · ${subject.incorrect} incorrect`}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="analysis-empty-inline">{loadingReview ? 'Loading subject details…' : 'No subject-level performance data is available.'}</div>
                )}

                <section className="analysis-card analysis-chapters">
                  <div className="analysis-section-heading">
                    <div><p className="analysis-eyebrow">CHAPTER PERFORMANCE</p><h2>{selectedSubject || 'All subjects'} · chapters to review</h2></div>
                    <span className="analysis-sort-note">Sorted by accuracy · lowest first</span>
                  </div>
                  {loadingReview ? (
                    <div className="analysis-inline-empty">Loading chapter performance…</div>
                  ) : chapterStats.length ? (
                    <div className="analysis-chapter-list">
                      {chapterStats.filter(chapter => !selectedSubject || chapter.subject === selectedSubject).map(chapter => {
                        const level = chapter.accuracy === null ? 'Unavailable' : chapter.accuracy >= 75 ? 'Strong' : chapter.accuracy >= 50 ? 'Average' : 'Needs improvement'
                        return (
                          <details className="analysis-chapter" key={chapter.key}>
                            <summary>
                              <span className={`analysis-chapter-status${level === 'Strong' ? ' is-strong' : level === 'Average' ? ' is-average' : level === 'Needs improvement' ? ' is-low' : ''}`} />
                              <span className="analysis-chapter-name"><strong>{chapter.chapter}</strong><small>{chapter.subject}</small></span>
                              <span className="analysis-chapter-value"><strong>{chapter.attempted}</strong><small>attempted</small></span>
                              <span className="analysis-chapter-value"><strong>{chapter.accuracy === null ? '—' : `${chapter.accuracy.toFixed(0)}%`}</strong><small>accuracy</small></span>
                              <span className="analysis-chapter-value"><strong>{chapter.marks.toFixed(1)} / {chapter.maxMarks.toFixed(1)}</strong><small>marks obtained</small></span>
                              <span className="analysis-chapter-badge">{level}</span>
                              <ChevronDown size={17} />
                            </summary>
                            <div className="analysis-chapter-detail">
                              <span>{chapter.correct} correct</span><span>{chapter.incorrect} incorrect</span>
                              <span>Average solving time unavailable: no per-question timing data was saved.</span>
                            </div>
                          </details>
                        )
                      })}
                      {!chapterStats.some(chapter => !selectedSubject || chapter.subject === selectedSubject) && (
                        <div className="analysis-inline-empty">No chapter classifications are available for this subject.</div>
                      )}
                    </div>
                  ) : (
                    <div className="analysis-inline-empty">Chapter data will appear when question review is available.</div>
                  )}
                  {selectedSubject && (
                    <button type="button" className="analysis-text-link analysis-clear-subject" onClick={() => setSelectedSubject('')}>Show all subjects</button>
                  )}
                </section>
              </section>
            )}

            {activeTab === 'coach' && (
              <section className="analysis-panel">
                <div className="analysis-coach-banner">
                  <div className="analysis-coach-mark"><Sparkles size={20} /></div>
                  <div><p className="analysis-eyebrow">AI DIAGNOSTIC COACH</p><h2>A data-grounded review of this attempt</h2><p>Insights appear only after the configured AI service returns a diagnosis.</p></div>
                  <button type="button" className="analysis-button analysis-button--primary" onClick={() => void requestAiAnalysis()} disabled={aiLoading}>
                    {aiLoading ? <LoaderCircle size={16} className="analysis-spin" /> : <Sparkles size={16} />}
                    {aiLoading ? 'Analyzing…' : aiAnalytics ? 'Refresh diagnosis' : 'Generate diagnosis'}
                  </button>
                </div>
                {aiLoading ? (
                  <div className="analysis-ai-loading" role="status"><LoaderCircle size={22} className="analysis-spin" />Analyzing the saved score and subject results…</div>
                ) : aiError ? (
                  <div className="analysis-ai-error" role="alert"><CircleAlert size={20} /><div><strong>AI analysis unavailable</strong><p>{aiError}</p><button type="button" className="analysis-text-link" onClick={() => void requestAiAnalysis()}>Try again</button></div></div>
                ) : aiAnalytics ? (
                  <>
                    <section className="analysis-card analysis-diagnosis-card">
                      <p className="analysis-eyebrow">PERFORMANCE SUMMARY</p>
                      <h3>Coach diagnosis</h3>
                      <p>{aiAnalytics.summaryDiagnosis || 'The AI service did not return a summary for this attempt.'}</p>
                    </section>
                    <div className="analysis-ai-metrics">
                      {aiAnalytics.projectedPercentile && <article className="analysis-card"><span>Estimated CET percentile</span><strong>{aiAnalytics.projectedPercentile}</strong><small>AI estimate, not an official result</small></article>}
                      {aiAnalytics.estimatedCetRank && <article className="analysis-card"><span>Estimated state rank</span><strong>{aiAnalytics.estimatedCetRank}</strong><small>AI estimate, not an official rank</small></article>}
                      {aiAnalytics.speedAndAccuracyAnalysis && <article className="analysis-card"><span>Time & accuracy observation</span><strong className="analysis-ai-text">{aiAnalytics.speedAndAccuracyAnalysis}</strong></article>}
                    </div>
                    <div className="analysis-ai-columns">
                      {aiAnalytics.strengths?.length > 0 && <section className="analysis-card"><h3><Check size={17} />Observed strengths</h3><ul>{aiAnalytics.strengths.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul></section>}
                      {aiAnalytics.weaknesses?.length > 0 && <section className="analysis-card"><h3><Target size={17} />Areas to improve</h3><ul>{aiAnalytics.weaknesses.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul></section>}
                    </div>
                    {aiAnalytics.actionPlan?.length > 0 && (
                      <section className="analysis-card analysis-action-plan">
                        <p className="analysis-eyebrow">RECOMMENDED NEXT STEPS</p><h3>Revision plan</h3>
                        <div>{aiAnalytics.actionPlan.map((item, index) => <article key={`${item.subject}-${item.focus}-${index}`}><span>{item.priority} priority</span><strong>{item.subject} · {item.focus}</strong><p>{item.action}</p></article>)}</div>
                      </section>
                    )}
                    {aiAnalytics.coachVerdict && <blockquote className="analysis-coach-verdict"><Lightbulb size={18} /><p>{aiAnalytics.coachVerdict}</p></blockquote>}
                  </>
                ) : (
                  <div className="analysis-empty-inline analysis-ai-empty"><Sparkles size={22} /><strong>No AI diagnosis has been generated for this result.</strong><span>Generate one to see performance observations and personalized next steps.</span></div>
                )}
              </section>
            )}

            {(activeTab === 'questions' || activeTab === 'solutions') && (
              <section className="analysis-panel">
                {activeTab === 'solutions' ? (
                  <div className="analysis-booklet-banner">
                    <div className="analysis-booklet-icon"><BookOpen size={22} /></div>
                    <div><p className="analysis-eyebrow">SOLUTION BOOKLET</p><h2>Complete solutions for {result.testName}</h2><p>Download a branded PDF with your result summary, questions, verified answers, and available explanations.</p></div>
                    <button type="button" className="analysis-button analysis-button--primary" onClick={() => void downloadBooklet()} disabled={bookletLoading || loadingReview || !totalQuestions}>
                      {bookletLoading ? <LoaderCircle size={17} className="analysis-spin" /> : <ArrowDownToLine size={17} />}
                      {bookletLoading ? 'Preparing booklet…' : 'Download booklet'}
                    </button>
                    <button type="button" className="analysis-button analysis-button--quiet" onClick={() => void shareResult()}><Share2 size={16} />Share result</button>
                    {(actionMessage || actionError) && <p className={`analysis-action-feedback${actionError ? ' is-error' : ''}`} role={actionError ? 'alert' : 'status'}>{actionError || actionMessage}</p>}
                  </div>
                ) : (
                  <div className="analysis-question-heading"><div><p className="analysis-eyebrow">REVIEW YOUR RESPONSES</p><h2>Question-by-question analysis</h2><p>Correct answers and solutions are shown from the result’s authorized question review.</p></div><span className="analysis-question-count"><strong>{reviewedQuestions.length}</strong> questions</span></div>
                )}

                <div className="analysis-question-toolbar">
                  <div className="analysis-filter-tabs" role="group" aria-label="Filter questions">
                    {questionFilters.map(filter => (
                      <button type="button" key={filter.id} className={questionFilter === filter.id ? 'is-active' : ''} aria-pressed={questionFilter === filter.id} onClick={() => setQuestionFilter(filter.id)}>
                        {filter.label}<span>{filter.count}</span>
                      </button>
                    ))}
                  </div>
                  {activeTab === 'questions' && <button type="button" className="analysis-button analysis-button--quiet" onClick={shareResult}><Share2 size={16} />Share result</button>}
                </div>
                {loadingReview ? (
                  <div className="analysis-inline-empty" role="status"><LoaderCircle size={18} className="analysis-spin" />Loading question review…</div>
                ) : !reviewedQuestions.length ? (
                  <div className="analysis-empty-inline"><BookOpen size={22} /><strong>Question review is not available</strong><span>{reviewError || 'There are no question details attached to this result.'}</span></div>
                ) : !filteredQuestions.length ? (
                  <div className="analysis-empty-inline">No questions match this filter.</div>
                ) : (
                  <>
                    {renderQuestionCards(activeTab === 'solutions')}
                    {activeTab === 'solutions' && reviewedQuestions.some(item => !item.question.solution) && (
                      <p className="analysis-solution-note">Some questions do not have a reference explanation. AI explanations can be requested from the question review when available.</p>
                    )}
                  </>
                )}
              </section>
            )}

            <footer className="analysis-footer">
              <span><Trophy size={15} /> CET NOVA · Your effort, clearly measured.</span>
              <button type="button" onClick={() => onNavigate?.('results')}>View all results</button>
            </footer>
          </>
        )}
      </main>
    </div>
  )
}
