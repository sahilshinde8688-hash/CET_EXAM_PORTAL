import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileDown,
  LoaderCircle,
  Search,
  Target,
  Trophy,
} from 'lucide-react'
import type { MobileNavigationProps, Page } from './Sidebar'
import { session, testsAPI, type AuthUser, type TestResult } from '../lib/api'
import { downloadTestHistoryCSV } from '../lib/exportUtils'
import { filterMyResults, getMyResultsSummary, getResultType, getResultTypeLabel, type ResultTypeFilter } from '../lib/myResults'
import TestInterface from './TestInterface'
import LoadingIndicator from './LoadingIndicator'
import '../myResults.css'

interface ResultsProps extends MobileNavigationProps {
  onNavigate?: (page: Page) => void
}

const HISTORY_BATCH_SIZE = 500
const RESULTS_PER_PAGE = 10
const number = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const formatDate = (value: string) => {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'Date unavailable'
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

const FILTERS: Array<{ value: ResultTypeFilter; label: string }> = [
  { value: 'all', label: 'All Tests' },
  { value: 'full-mock', label: 'Full Mock Tests' },
  { value: 'subject', label: 'Subject Tests' },
  { value: 'chapter', label: 'Chapter Tests' },
]

export default function Results({ onNavigate, mobileNavOpen, onOpenMobileNav }: ResultsProps) {
  const user = session.get<AuthUser>()
  const profileName = user?.name?.trim() || 'Student'
  const profileInitials = profileName
    .split(/\s+/)
    .map(part => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
  const branchLabel = user?.branch
    ? `${user.branch}${user.batch ? ` · Batch ${user.batch}` : ''}`
    : user?.batch ? `Batch ${user.batch}` : 'MHT-CET student'
  const [results, setResults] = useState<TestResult[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [typeFilter, setTypeFilter] = useState<ResultTypeFilter>('all')
  const [search, setSearch] = useState('')
  const [sortNewestFirst, setSortNewestFirst] = useState(true)
  const [page, setPage] = useState(1)
  const [reviewingTest, setReviewingTest] = useState<TestResult | null>(null)
  const [openingReviewId, setOpeningReviewId] = useState('')
  const [busyAction, setBusyAction] = useState('')
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({})
  const [actionNotice, setActionNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const loadHistory = async () => {
      setLoading(true)
      setLoadError('')
      try {
        const allResults: TestResult[] = []
        let currentPage = 1
        let hasMore = true
        while (hasMore) {
          const response = await testsAPI.getMyHistoryPage({
            page: currentPage,
            limit: HISTORY_BATCH_SIZE,
            signal: controller.signal,
          })
          if (!Array.isArray(response.results) || typeof response.hasMore !== 'boolean') {
            throw new Error('The examination history response was incomplete. Please retry.')
          }
          allResults.push(...response.results)
          hasMore = response.hasMore
          currentPage += 1
        }
        allResults.sort((a, b) => Date.parse(b.attemptedAt) - Date.parse(a.attemptedAt))
        if (!controller.signal.aborted) setResults(allResults)
      } catch (error) {
        if (!controller.signal.aborted) {
          setLoadError(error instanceof Error ? error.message : 'Unable to load examination history.')
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    void loadHistory()
    return () => controller.abort()
  }, [reloadKey])

  const summary = useMemo(() => getMyResultsSummary(results), [results])
  const filterCounts = useMemo(() => ({
    all: results.length,
    'full-mock': results.filter(result => getResultType(result) === 'full-mock').length,
    subject: results.filter(result => getResultType(result) === 'subject').length,
    chapter: results.filter(result => getResultType(result) === 'chapter').length,
  }), [results])
  const filteredResults = useMemo(() => {
    const filtered = filterMyResults(results, typeFilter, search)
    return filtered.sort((a, b) => {
      const difference = Date.parse(a.attemptedAt) - Date.parse(b.attemptedAt)
      return sortNewestFirst ? -difference : difference
    })
  }, [results, search, sortNewestFirst, typeFilter])
  const pageCount = Math.max(1, Math.ceil(filteredResults.length / RESULTS_PER_PAGE))
  const pageResults = filteredResults.slice((page - 1) * RESULTS_PER_PAGE, page * RESULTS_PER_PAGE)

  useEffect(() => {
    setPage(1)
  }, [search, sortNewestFirst, typeFilter])

  const openReview = async (result: TestResult) => {
    setOpeningReviewId(result._id)
    setActionNotice('')
    setActionErrors(previous => ({ ...previous, [result._id]: '' }))
    try {
      const review = await testsAPI.getReview(result._id)
      if (review.result._id !== result._id) {
        throw new Error('The returned review does not match this examination.')
      }
      setReviewingTest(review.result)
    } catch (error) {
      setActionErrors(previous => ({
        ...previous,
        [result._id]: error instanceof Error ? error.message : 'Unable to open this examination review.',
      }))
    } finally {
      setOpeningReviewId('')
    }
  }

  const handleDownloadReport = async (result: TestResult) => {
    const actionId = `${result._id}:report`
    setBusyAction(actionId)
    setActionNotice('')
    setActionErrors(previous => ({ ...previous, [result._id]: '' }))
    try {
      const review = await testsAPI.getReview(result._id)
      if (review.result._id !== result._id) {
        throw new Error('The returned review does not match this examination.')
      }
      if (!review.questions.length) throw new Error('No questions are available for this examination report.')
      const { downloadStudentAttemptReportPdf } = await import('../lib/studentAttemptReportPdf')
      await downloadStudentAttemptReportPdf(review.result, user, review.questions)
      setActionNotice(`Report downloaded for ${result.testName}.`)
    } catch (error) {
      setActionErrors(previous => ({
        ...previous,
        [result._id]: error instanceof Error ? error.message : 'The report could not be generated. Try again.',
      }))
    } finally {
      setBusyAction('')
    }
  }

  const handleDownloadBooklet = async (result: TestResult) => {
    const actionId = `${result._id}:booklet`
    setBusyAction(actionId)
    setActionNotice('')
    setActionErrors(previous => ({ ...previous, [result._id]: '' }))
    try {
      const review = await testsAPI.getReview(result._id)
      if (review.result._id !== result._id) {
        throw new Error('The returned review does not match this examination.')
      }
      const { downloadSolutionsBookletPdf } = await import('../lib/solutionsBookletPdfDocument')
      await downloadSolutionsBookletPdf({
        testName: review.result.testName || result.testName,
        testId: review.result._id,
        candidateName: user?.name || 'Student',
        rollNumber: user?.mhcetId || '',
        result: review.result,
        questions: review.questions,
      })
      setActionNotice(`Booklet downloaded for ${result.testName}.`)
    } catch (error) {
      setActionErrors(previous => ({
        ...previous,
        [result._id]: error instanceof Error
          ? error.message
          : 'The booklet could not be generated. Confirm the connection and try again.',
      }))
    } finally {
      setBusyAction('')
    }
  }

  if (reviewingTest) {
    return (
      <TestInterface
        onClose={() => setReviewingTest(null)}
        examName={reviewingTest.testName || 'MHT-CET Mock Test'}
        reviewResultId={reviewingTest._id}
        reviewMode
        pastAnswers={reviewingTest.answers || {}}
        pastResultData={{
          score: reviewingTest.score,
          maxScore: reviewingTest.totalMarks,
          duration: reviewingTest.duration || 0,
          total: reviewingTest.totalQuestions || 0,
          answered: (reviewingTest.correct || 0) + (reviewingTest.incorrect || 0),
          notAnswered: reviewingTest.unanswered || 0,
          marked: 0,
          correct: reviewingTest.correct || 0,
          incorrect: reviewingTest.incorrect || 0,
        }}
      />
    )
  }

  return (
    <div className="mr-root">
      <main className="mr-main">
        <header className="mr-topbar">
          <div className="mr-topbar-title">
            <button
              type="button"
              className="mr-menu-button"
              onClick={onOpenMobileNav}
              aria-label="Open navigation menu"
              aria-expanded={mobileNavOpen}
              aria-controls="student-navigation-drawer"
            >
              <span className="material-symbols-outlined">menu</span>
            </button>
            <div>
              <p className="mr-eyebrow">CET NOVA · STUDENT PORTAL</p>
              <h1>My Results</h1>
            </div>
          </div>
          <div className="mr-topbar-account">
            <button type="button" className="mr-link-button" onClick={() => onNavigate?.('analytics')}>
              Performance analytics
            </button>
            <button
              type="button"
              className="mr-profile-trigger"
              onClick={() => onNavigate?.('settings')}
              aria-label={`Open ${profileName}'s account settings`}
              title={`${profileName} · ${branchLabel}`}
            >
              <span className="mr-profile-avatar" aria-hidden="true">{profileInitials}</span>
              <span className="mr-profile-copy">
                <strong>{profileName}</strong>
                <small>{branchLabel}</small>
              </span>
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="mr-content">
          <section className="mr-intro">
            <div>
              <h2>Examination history</h2>
              <p>Track your examination history and download your performance reports.</p>
            </div>
            <button
              type="button"
              className="mr-export-button"
              onClick={() => downloadTestHistoryCSV(filteredResults, user?.name)}
              disabled={!filteredResults.length}
            >
              <FileDown size={17} aria-hidden="true" />
              Export history
            </button>
          </section>

          {loadError && (
            <div className="mr-load-error" role="alert">
              <CircleAlert size={20} aria-hidden="true" />
              <span>{loadError}</span>
              <button type="button" onClick={() => setReloadKey(key => key + 1)}>Retry</button>
            </div>
          )}

          <section className="mr-stats" aria-label="Examination overview">
            <article className="mr-stat-card">
              <span className="mr-stat-icon mr-stat-icon--blue"><CalendarDays size={19} aria-hidden="true" /></span>
              <div><p>Total tests attempted</p><strong>{loading ? '—' : summary.testsAttempted}</strong><small>Completed examinations</small></div>
            </article>
            <article className="mr-stat-card">
              <span className="mr-stat-icon mr-stat-icon--violet"><Trophy size={19} aria-hidden="true" /></span>
              <div><p>Average score</p><strong>{loading ? '—' : `${summary.averageScore.toFixed(1)}%`}</strong><small>Mean score percentage per test</small></div>
            </article>
            <article className="mr-stat-card">
              <span className="mr-stat-icon mr-stat-icon--green"><Target size={19} aria-hidden="true" /></span>
              <div><p>Average accuracy</p><strong>{loading ? '—' : `${summary.averageAccuracy.toFixed(1)}%`}</strong><small>Correct answers / attempted questions</small></div>
            </article>
          </section>

          <section className="mr-history-panel">
            <div className="mr-history-heading">
              <div>
                <h2>Your examinations</h2>
                <p>Completed attempts and their downloadable documents</p>
              </div>
            </div>

            <div className="mr-toolbar">
              <div className="mr-filter-tabs" aria-label="Filter examinations by type">
                {FILTERS.map(filter => (
                  <button
                    key={filter.value}
                    type="button"
                    aria-pressed={typeFilter === filter.value}
                    className={`mr-filter-tab${typeFilter === filter.value ? ' is-active' : ''}`}
                    onClick={() => setTypeFilter(filter.value)}
                  >
                    {filter.label}<span>{filterCounts[filter.value]}</span>
                  </button>
                ))}
              </div>
              <div className="mr-controls">
                <label className="mr-search">
                  <Search size={17} aria-hidden="true" />
                  <span className="sr-only">Search examination name</span>
                  <input
                    type="search"
                    placeholder="Search examination"
                    value={search}
                    onChange={event => setSearch(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="mr-sort-button"
                  onClick={() => setSortNewestFirst(value => !value)}
                  aria-label={sortNewestFirst ? 'Sorted newest first; switch to oldest first' : 'Sorted oldest first; switch to newest first'}
                >
                  {sortNewestFirst ? <ArrowDownWideNarrow size={16} aria-hidden="true" /> : <ArrowUpNarrowWide size={16} aria-hidden="true" />}
                  {sortNewestFirst ? 'Newest' : 'Oldest'}
                </button>
              </div>
            </div>

            {actionNotice && <p className="mr-action-notice" role="status">{actionNotice}</p>}

            {loading ? (
              <div className="mr-loading"><LoadingIndicator message="Loading your examination history..." /></div>
            ) : filteredResults.length === 0 ? (
              <div className="mr-empty">
                <span className="mr-empty-icon"><CalendarDays size={24} aria-hidden="true" /></span>
                <h3>{results.length ? 'No matching examinations' : 'No completed tests yet'}</h3>
                <p>{results.length ? 'Try another test type or search term.' : 'Your completed examinations and reports will appear here.'}</p>
                {search || typeFilter !== 'all' ? (
                  <button type="button" className="mr-clear-filters" onClick={() => { setSearch(''); setTypeFilter('all') }}>
                    Clear filters
                  </button>
                ) : null}
              </div>
            ) : (
              <>
                <div className="mr-table-head" aria-hidden="true">
                  <span>Examination</span><span>Date</span><span>Score</span><span>Percentage</span><span>Status</span><span>Downloads</span>
                </div>
                <div className="mr-result-list">
                  {pageResults.map(result => {
                    const score = number(result.score)
                    const maxMarks = number(result.totalMarks)
                    const percentage = maxMarks > 0 ? score / maxMarks * 100 : 0
                    const id = result._id
                    const reportBusy = busyAction === `${id}:report`
                    const bookletBusy = busyAction === `${id}:booklet`
                    const reviewBusy = openingReviewId === id
                    const error = actionErrors[id]

                    return (
                      <article className="mr-result-row" key={id}>
                        <div className="mr-exam-cell">
                          <button
                            type="button"
                            className="mr-exam-title"
                            disabled={Boolean(openingReviewId)}
                            onClick={() => void openReview(result)}
                          >
                            {reviewBusy ? <LoaderCircle size={16} className="mr-spin" aria-hidden="true" /> : null}
                            {result.testName || 'Examination'}
                          </button>
                          <span className={`mr-type-badge mr-type-badge--${getResultType(result)}`}>
                            {getResultTypeLabel(result)}
                          </span>
                        </div>
                        <div className="mr-value-cell">
                          <span className="mr-mobile-label">Date</span>
                          <span className="mr-date"><CalendarDays size={14} aria-hidden="true" />{formatDate(result.attemptedAt)}</span>
                        </div>
                        <div className="mr-value-cell">
                          <span className="mr-mobile-label">Score</span>
                          <strong className="mr-score">{score}<span> / {maxMarks}</span></strong>
                        </div>
                        <div className="mr-value-cell">
                          <span className="mr-mobile-label">Percentage</span>
                          <strong className="mr-percentage">{percentage.toFixed(1)}%</strong>
                        </div>
                        <div className="mr-value-cell">
                          <span className="mr-mobile-label">Status</span>
                          <span className="mr-completed"><i />Completed</span>
                        </div>
                        <div className="mr-download-actions">
                          <button
                            type="button"
                            className="mr-download-button mr-download-button--secondary"
                            disabled={Boolean(busyAction)}
                            onClick={() => void handleDownloadReport(result)}
                          >
                            {reportBusy ? <LoaderCircle size={16} className="mr-spin" aria-hidden="true" /> : <FileDown size={16} aria-hidden="true" />}
                            <span>{reportBusy ? 'Preparing…' : 'Download Report'}</span>
                          </button>
                          <button
                            type="button"
                            className="mr-download-button mr-download-button--primary"
                            disabled={Boolean(busyAction)}
                            onClick={() => void handleDownloadBooklet(result)}
                          >
                            {bookletBusy ? <LoaderCircle size={16} className="mr-spin" aria-hidden="true" /> : <BookOpen size={16} aria-hidden="true" />}
                            <span>{bookletBusy ? 'Preparing…' : 'Download Entire Booklet'}</span>
                          </button>
                        </div>
                        {error && (
                          <p className="mr-row-error" role="alert">
                            <CircleAlert size={15} aria-hidden="true" />{error}
                          </p>
                        )}
                      </article>
                    )
                  })}
                </div>
                <footer className="mr-pagination">
                  <span>Showing {filteredResults.length ? (page - 1) * RESULTS_PER_PAGE + 1 : 0}–{Math.min(page * RESULTS_PER_PAGE, filteredResults.length)} of {filteredResults.length} examinations</span>
                  <div>
                    <button type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(current => Math.max(1, current - 1))}>
                      <ChevronLeft size={17} aria-hidden="true" />
                    </button>
                    <span>Page {page} of {pageCount}</span>
                    <button type="button" aria-label="Next page" disabled={page >= pageCount} onClick={() => setPage(current => Math.min(pageCount, current + 1))}>
                      <ChevronRight size={17} aria-hidden="true" />
                    </button>
                  </div>
                </footer>
              </>
            )}
          </section>

          <footer className="mr-footer">
            <span>CET NOVA · Your effort, clearly measured.</span>
            {onNavigate && <button type="button" className="mr-link-button" onClick={() => onNavigate('mocktests')}><Clock3 size={15} aria-hidden="true" />Start another test</button>}
          </footer>
        </div>
      </main>
    </div>
  )
}
