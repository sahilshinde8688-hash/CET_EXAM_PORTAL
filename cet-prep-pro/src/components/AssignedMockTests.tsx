import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { mockTestAssignmentsAPI, type MockTestAssignment, type StartedMockTest } from '../lib/api'
import ExamInstructions from './ExamInstructions'
import LoadingIndicator from './LoadingIndicator'
import TestInterface from './TestInterface'

type Props = { onBack?: () => void; embedded?: boolean; toolbarActions?: ReactNode; focusAssignmentId?: string }

const card: CSSProperties = { background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 14, padding: 20 }
const button: CSSProperties = { border: 0, background: 'var(--color-primary)', color: 'var(--color-on-primary)', borderRadius: 8, padding: '10px 16px', fontWeight: 700, cursor: 'pointer' }
const dateLabel = (value: string, timeZone = 'Asia/Kolkata') => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone })
const formatCountdown = (value: number) => {
  const seconds = Math.max(0, Math.floor(value / 1000))
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  return `${days ? `${days}d ` : ''}${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${remainder.toString().padStart(2, '0')}`
}
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Could not complete the request. Please try again.'

const enterFullscreen = async (): Promise<boolean> => {
  if (document.fullscreenElement) return true
  if (!document.documentElement.requestFullscreen) return false

  try {
    await document.documentElement.requestFullscreen()
    return Boolean(document.fullscreenElement)
  } catch (fullscreenError) {
    console.error('Could not enter fullscreen for assigned test:', fullscreenError)
    return false
  }
}

export default function AssignedMockTests({ onBack, embedded = false, toolbarActions, focusAssignmentId }: Props) {
  const [assignments, setAssignments] = useState<MockTestAssignment[]>([])
  const [loading, setLoading] = useState(true)
  const [now, setNow] = useState(Date.now())
  const [error, setError] = useState('')
  const [active, setActive] = useState<StartedMockTest | null>(null)
  const [pendingStart, setPendingStart] = useState<MockTestAssignment | null>(null)
  const [startingAssignmentId, setStartingAssignmentId] = useState<string | null>(null)
  const progressQueue = useRef<Promise<unknown>>(Promise.resolve())
  const assignmentRequestInFlight = useRef(false)
  const lastAssignmentRequestAt = useRef(0)

  const loadAssignments = useCallback(async (background = false) => {
    if (assignmentRequestInFlight.current) return
    if (background && (document.hidden || Date.now() - lastAssignmentRequestAt.current < 30_000)) return
    assignmentRequestInFlight.current = true
    lastAssignmentRequestAt.current = Date.now()
    if (!background) setLoading(true)
    try {
      const response = await mockTestAssignmentsAPI.getStudentAssignments()
      setAssignments(response.assignments)
      setError('')
    } catch (loadError) {
      setError(errorMessage(loadError))
    } finally {
      assignmentRequestInFlight.current = false
      if (!background) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadAssignments()
    const refreshInterval = window.setInterval(() => { void loadAssignments(true) }, 60000)
    const refreshOnFocus = () => { void loadAssignments(true) }
    window.addEventListener('focus', refreshOnFocus)
    return () => {
      window.clearInterval(refreshInterval)
      window.removeEventListener('focus', refreshOnFocus)
    }
  }, [loadAssignments])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!focusAssignmentId || loading) return
    document.getElementById(`assigned-notification-${focusAssignmentId}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [assignments, focusAssignmentId, loading])

  const start = useCallback(async (assignment: MockTestAssignment) => {
    setStartingAssignmentId(assignment._id)
    setError('')
    try {
      if (!await enterFullscreen()) {
        setError('Full-screen mode could not be enabled. Allow full-screen access in your browser and try again.')
        return
      }
      const started = await mockTestAssignmentsAPI.start(assignment._id)
      const hasAllQuestions = Array.isArray(started.questions)
        && Array.isArray(started.attempt?.questionIds)
        && started.questions.length === started.attempt.questionIds.length
        && started.questions.every((question, index) => question._id === started.attempt.questionIds[index])
      if (!hasAllQuestions) {
        throw new Error('The assigned test questions could not be loaded completely. Please retry.')
      }
      setPendingStart(null)
      setActive(started)
    } catch (startError) {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen().catch(() => {})
      }
      setError(errorMessage(startError))
      await loadAssignments()
    } finally {
      setStartingAssignmentId(null)
    }
  }, [loadAssignments])

  const prepareAssignment = async (assignment: MockTestAssignment) => {
    setError('')
    if (!await enterFullscreen()) {
      setError('Full-screen mode could not be enabled. Allow full-screen access in your browser and try again.')
      return
    }
    setPendingStart(assignment)
  }

  const cancelPendingStart = async () => {
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen()
      }
      setPendingStart(null)
    } catch (fullscreenError) {
      console.error('Could not exit fullscreen after cancelling assigned test:', fullscreenError)
      setError('Could not exit full-screen mode. Please use your browser’s exit full-screen control.')
    }
  }

  const saveProgress = useCallback(async (answers: Record<string, number>, timeSpent: number, questionTimeSpent?: Record<string, number>) => {
    if (!active || active.attempt.status !== 'in_progress') return
    const request = progressQueue.current
      .catch(() => undefined)
      .then(() => mockTestAssignmentsAPI.saveProgress(active.attempt._id, answers, timeSpent, questionTimeSpent))
    progressQueue.current = request
    await request
  }, [active])

  const submitAttempt = useCallback(async (answers: Record<string, number>, timeSpent: number, questionTimeSpent?: Record<string, number>) => {
    if (!active) throw new Error('The active assignment could not be found. Refresh and resume the test.')
    await progressQueue.current.catch(progressError => {
      console.error('Assigned-test progress save failed before submission:', progressError)
    })
    const response = await mockTestAssignmentsAPI.submit(active.attempt._id, answers, timeSpent, questionTimeSpent)
    setActive(current => current ? { ...current, attempt: response.attempt } : current)
    return response
  }, [active])

  const refreshActiveAssignment = useCallback(async () => {
    if (!active) return
    try {
      const response = await mockTestAssignmentsAPI.getStudentAssignments()
      setAssignments(response.assignments)
      const refreshed = response.assignments.find(assignment => assignment._id === active.assignment._id)
      if (refreshed) {
        setActive(current => current ? { ...current, assignment: refreshed } : current)
      }
    } catch (refreshError) {
      setError(errorMessage(refreshError))
    }
  }, [active])

  useEffect(() => {
    if (!active || active.attempt.status !== 'in_progress' || active.assignment.allowBackNavigation) return
    const guard = () => {
      window.history.pushState({ assignedTestGuard: true }, '')
      setError('Back navigation is disabled for this assigned test.')
    }
    window.history.pushState({ assignedTestGuard: true }, '')
    window.addEventListener('popstate', guard)
    return () => window.removeEventListener('popstate', guard)
  }, [active])

  if (pendingStart) {
    return (
      <ExamInstructions
        assignedTest
        assignmentName={pendingStart.mockTestName}
        assignmentSubject={pendingStart.subject || pendingStart.examType || 'Mock Test'}
        durationMinutes={pendingStart.duration}
        totalMarks={pendingStart.totalMarks}
        starting={startingAssignmentId === pendingStart._id}
        startError={error || null}
        onStart={() => { void start(pendingStart) }}
        onCancel={() => { void cancelPendingStart() }}
      />
    )
  }

  if (active) {
    return (
      <TestInterface
        key={active.attempt._id}
        onClose={() => {
          setActive(null)
          void loadAssignments()
        }}
        examName={active.assignment.mockTestName}
        durationMinutes={active.assignment.duration}
        questionCount={active.questions.length}
        questionIds={active.attempt.questionIds}
        assignedAttempt={active}
        onAssignedSave={saveProgress}
        onAssignedSubmit={submitAttempt}
        onAssignedSubmitted={refreshActiveAssignment}
        onAssignedRetake={() => {
          setActive(null)
          setPendingStart(active.assignment)
        }}
      />
    )
  }

  const Container = embedded ? 'section' : 'main'
  return <Container id={embedded ? 'assigned-mock-tests' : undefined} style={{ maxWidth: embedded ? 'none' : 1300, padding: embedded ? '8px 0 0' : 24, margin: embedded ? '24px 0 30px' : '0 auto', color: 'var(--color-text-primary)' }}>
    <header className={embedded ? 'mt-assigned-header' : undefined} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
      <div>{!embedded && <button type="button" style={{ ...button, background: 'var(--color-primary-hover)', marginBottom: 10 }} onClick={onBack}>← Mock Tests</button>}<h2 className={embedded ? 'mt-hero-title' : undefined} style={{ margin: 0, ...(embedded ? { fontSize: 22 } : {}) }}>Assigned Mock Tests</h2><p className={embedded ? 'mt-hero-sub' : undefined} style={{ color: 'var(--color-text-primary)', margin: '5px 0 0' }}>Tests assigned to your student account.</p></div>
      <div className={embedded ? 'mt-assigned-toolbar' : undefined}>
        {toolbarActions}
        <button className={embedded ? 'mt-quick-btn' : undefined} style={embedded ? undefined : { ...button, background: 'var(--color-primary-hover)' }} onClick={() => void loadAssignments()}>Refresh</button>
      </div>
    </header>
    {error && <p role="alert" style={{ ...card, color: 'var(--color-error)', borderColor: 'var(--color-surface-secondary)' }}>{error}</p>}
    {focusAssignmentId && !loading && !assignments.some(assignment => assignment._id === focusAssignmentId) && (
      <p role="status" style={{ ...card, color: 'var(--color-text-primary)' }}>This assigned test is no longer available in your account.</p>
    )}
    {loading ? <LoadingIndicator message="Loading assigned mock tests..." /> : assignments.length === 0 && !error ? <section className={embedded ? 'mt-empty' : undefined} style={embedded ? undefined : card}>No mock tests have been assigned to you yet.</section> : assignments.length > 0 && (
      <div className={embedded ? 'mt-cards-grid mt-assigned-cards-grid' : undefined} style={embedded ? undefined : { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: 16 }}>
        {assignments.map(assignment => {
          const startAt = new Date(assignment.startDateTime).getTime()
          const endAt = new Date(assignment.endDateTime).getTime()
          const attemptSubmitted = assignment.hasSubmittedAttempt === true
          const status = assignment.status === 'In Progress' && now < endAt
            ? 'In Progress'
            : attemptSubmitted
              ? 'Submitted'
              : now >= endAt
                ? 'Expired'
                : now < startAt
                  ? 'Upcoming'
                  : assignment.status === 'Completed'
                    ? 'Submitted'
                    : 'Available'
          const canResume = status === 'In Progress' && assignment.allowResume
          const canStart = status === 'Available' || canResume
          const attemptStatusText = status === 'In Progress'
            ? assignment.allowResume
              ? 'In-progress attempt · resume available'
              : 'Resume disabled for this test'
            : assignment.attemptsRemaining === null
              ? 'Unlimited attempts'
              : `${assignment.attemptsRemaining ?? 0} attempts left`
          const isFocused = assignment._id === focusAssignmentId
          const chapterNames = assignment.chapters?.length ? assignment.chapters.join(', ') : 'Not specified'
          return <article
            key={assignment._id}
            id={isFocused ? `assigned-notification-${assignment._id}` : undefined}
            className={embedded ? 'mt-glass-card mt-test-card mt-assigned-card' : undefined}
            style={{ ...(embedded ? {} : card), ...(isFocused ? { borderColor: 'var(--color-text-primary)', boxShadow: '0 0 0 3px rgba(var(--color-primary-rgb), .18)' } : {}) }}
          >
            {embedded ? (
              <>
                <div className="mt-assigned-card-top">
                  <div className="mt-card-icon mt-icon--blue"><span className="material-symbols-outlined">assignment</span></div>
                  <div className="mt-card-primary">
                    <div className="mt-assigned-title-row">
                      <h3 className="mt-card-title">{assignment.mockTestName}</h3>
                      <span className="mt-diff-badge mt-diff-medium">{status}</span>
                    </div>
                    <p className="mt-card-desc">{assignment.subject || assignment.examType || 'Mock Test'} · {assignment.questionCount ?? '—'} questions</p>
                  </div>
                </div>
                <div className="mt-card-details">
                  <div className="mt-card-meta">
                    <span className="mt-meta-item"><span className="material-symbols-outlined">format_list_bulleted</span>{assignment.questionCount ?? '—'} Questions</span>
                    <span className="mt-meta-item"><span className="material-symbols-outlined">schedule</span>{assignment.duration} Mins</span>
                    <span className="mt-meta-item"><span className="material-symbols-outlined">grade</span>{assignment.totalMarks ?? '—'} Total Marks</span>
                  </div>
                  <div className="mt-test-tags">
                    {status === 'Available' && <span className="mt-recommended-badge">Assigned to you</span>}
                  </div>
                  <p className="mt-assigned-chapters"><strong>Chapters:</strong> {chapterNames}</p>
                  <div className="mt-assigned-schedule">
                    <p><strong>Start:</strong> {dateLabel(assignment.startDateTime, assignment.timeZone)}</p>
                    <p><strong>Expiry:</strong> {dateLabel(assignment.endDateTime, assignment.timeZone)} ({assignment.timeZone})</p>
                    {status === 'Upcoming' && <p role="timer"><strong>Available in:</strong> {formatCountdown(startAt - now)}</p>}
                    {status === 'Available' && <p role="timer"><strong>Closes in:</strong> {formatCountdown(endAt - now)}</p>}
                    {assignment.results?.map((item, index) => <p key={`${assignment._id}-result-${index}`}><strong>Attempt {index + 1} result:</strong> {item.score} / {item.totalMarks}</p>)}
                  </div>
                </div>
                <div className="mt-test-footer">
                  <span className="mt-attempt-status">
                    {attemptStatusText}
                  </span>
                  <button
                    type="button"
                    className={`mt-start-btn${canStart ? ' mt-start-btn--primary' : ''}`}
                    disabled={!canStart || (status !== 'In Progress' && assignment.attemptsRemaining === 0) || startingAssignmentId === assignment._id}
                    onClick={() => status === 'In Progress' ? void start(assignment) : void prepareAssignment(assignment)}
                  >
                    {startingAssignmentId === assignment._id ? 'Starting…' : status === 'In Progress' ? 'Resume Test' : status === 'Upcoming' ? 'Starts Soon' : status === 'Available' ? 'View Instructions' : status === 'Submitted' ? 'Submitted' : 'Test Expired'}
                    {canStart && <span className="material-symbols-outlined">arrow_forward</span>}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                  <h3 style={{ fontSize: 19, margin: 0 }}>{assignment.mockTestName}</h3>
                  <span style={{ borderRadius: 99, padding: '4px 9px', background: 'var(--color-surface)', fontSize: 12, fontWeight: 700 }}>{status}</span>
                </div>
                <p style={{ color: 'var(--color-text-primary)' }}>{assignment.subject || assignment.examType || 'Mock Test'} · {assignment.questionCount ?? '—'} questions</p>
                <div style={{ display: 'grid', gap: 5, margin: '0 0 16px' }}>
                  <span><span className="material-symbols-outlined">format_list_bulleted</span>{assignment.questionCount ?? '—'} Questions</span>
                  <span><span className="material-symbols-outlined">schedule</span>{assignment.duration} Mins</span>
                  <span><span className="material-symbols-outlined">grade</span>{assignment.totalMarks ?? '—'} Total Marks</span>
                  <span>Attempts: {attemptStatusText}</span>
                </div>
                <p><strong>Chapters:</strong> {chapterNames}</p>
                <div style={{ marginBottom: 14 }}>
                  <p><strong>Start:</strong> {dateLabel(assignment.startDateTime, assignment.timeZone)}</p>
                  <p><strong>Expiry:</strong> {dateLabel(assignment.endDateTime, assignment.timeZone)} ({assignment.timeZone})</p>
                  {status === 'Upcoming' && <p role="timer"><strong>Available in:</strong> {formatCountdown(startAt - now)}</p>}
                  {status === 'Available' && <p role="timer"><strong>Closes in:</strong> {formatCountdown(endAt - now)}</p>}
                  {assignment.results?.map((item, index) => <p key={`${assignment._id}-result-${index}`}><strong>Attempt {index + 1} result:</strong> {item.score} / {item.totalMarks}</p>)}
                </div>
                <button
                  type="button"
                  disabled={!canStart || (status !== 'In Progress' && assignment.attemptsRemaining === 0) || startingAssignmentId === assignment._id}
                  style={{ ...button, opacity: canStart && assignment.attemptsRemaining !== 0 ? 1 : 0.5 }}
                  onClick={() => status === 'In Progress' ? void start(assignment) : void prepareAssignment(assignment)}
                >
                  {startingAssignmentId === assignment._id ? 'Starting…' : status === 'In Progress' ? 'Resume Test' : status === 'Upcoming' ? 'Starts Soon' : status === 'Available' ? 'View Instructions' : status === 'Submitted' ? 'Submitted' : 'Test Expired'}
                </button>
              </>
            )}
          </article>
        })}
      </div>
    )}
  </Container>
}
