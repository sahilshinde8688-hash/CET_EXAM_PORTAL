import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowUpWideNarrow,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  Download,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  Radio,
  Search,
  Users,
  X,
} from 'lucide-react'
import {
  examReportsAPI,
  mockTestAssignmentsAPI,
  mockTestsAPI,
  session,
  testsAPI,
  type AdminExamResult,
  type AuthUser,
  type MockTest,
  type MockTestAssignment,
  type Question,
  type TeacherExamReportListItem,
  type TestResult,
} from '../lib/api'
import '../examReports.css'

type TestStatus = 'Live' | 'Completed' | 'Scheduled'
type ResultSort = 'latest' | 'highest' | 'lowest' | 'name'

interface ReportCard {
  id: string
  reportId: string
  test: MockTest
  assignment?: MockTestAssignment
  title: string
  subject: string
  branch: string
  date: string
  status: TestStatus
  attempted: number
  totalMarks: number
}

interface StudentReview {
  result: TestResult
  questions: Question[]
}

const BRANCHES = ['Worli', 'Byculla', 'Prabhadevi']
const PAGE_SIZE = 25
const admin = () => session.get<AuthUser>()
const nameOf = (result: AdminExamResult) => typeof result.userId === 'object' ? result.userId.name : 'Student'
const emailOf = (result: AdminExamResult) => typeof result.userId === 'object' ? result.userId.email : ''
const studentIdOf = (result: AdminExamResult) => typeof result.userId === 'object' ? result.userId.mhcetId || result.userId._id : String(result.userId)
const safeNumber = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0
const percentage = (result: Pick<TestResult, 'score' | 'totalMarks'>) =>
  result.totalMarks > 0 ? (result.score / result.totalMarks) * 100 : 0
const passingThreshold = (test: MockTest | undefined) => {
  const rawThreshold = test?.config?.passingPercentage
  if (rawThreshold === undefined || rawThreshold === null || rawThreshold === '') return null
  const threshold = Number(rawThreshold)
  return Number.isFinite(threshold) && threshold >= 0 && threshold <= 100 ? threshold : null
}
const reportDate = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}
const statusFor = (test: MockTest, assignment?: MockTestAssignment): TestStatus => {
  if (assignment) {
    if (assignment.schedulingStatus === 'expired' || Date.parse(assignment.endDateTime) <= Date.now()) return 'Completed'
    if (assignment.schedulingStatus === 'scheduled' || Date.parse(assignment.startDateTime) > Date.now()) return 'Scheduled'
    return 'Live'
  }
  if (test.status === 'scheduled' || (test.scheduledDate && Date.parse(test.scheduledDate) > Date.now())) return 'Scheduled'
  return test.status === 'active' ? 'Live' : 'Completed'
}
const chaptersFor = (test: MockTest) => {
  const chapters = test.config?.chapters
  if (Array.isArray(chapters)) return chapters.map(String).join(', ')
  return typeof chapters === 'string' ? chapters : ''
}
const toCsv = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`

export default function AdminExamReports() {
  const currentAdmin = admin()
  const superAdmin = currentAdmin?.adminRole === 'Super Admin'
  const adminBranch = currentAdmin?.branch || ''
  const [tests, setTests] = useState<MockTest[]>([])
  const [assignments, setAssignments] = useState<MockTestAssignment[]>([])
  const [reportSummaries, setReportSummaries] = useState<TeacherExamReportListItem[]>([])
  const [cardsLoading, setCardsLoading] = useState(true)
  const [pageError, setPageError] = useState('')
  const [testSearch, setTestSearch] = useState('')
  const [branchFilter, setBranchFilter] = useState(superAdmin ? 'All' : adminBranch)
  const [subjectFilter, setSubjectFilter] = useState('All')
  const [statusFilter, setStatusFilter] = useState<'All' | TestStatus>('All')
  const [testDateFrom, setTestDateFrom] = useState('')
  const [testDateTo, setTestDateTo] = useState('')
  const [selected, setSelected] = useState<ReportCard | null>(null)
  const [results, setResults] = useState<AdminExamResult[]>([])
  const [totalResults, setTotalResults] = useState(0)
  const [summary, setSummary] = useState<TeacherExamResultSummary | null>(null)
  const [resultsPage, setResultsPage] = useState(1)
  const [resultsLoading, setResultsLoading] = useState(false)
  const [resultsError, setResultsError] = useState('')
  const [resultSearch, setResultSearch] = useState('')
  const [debouncedResultSearch, setDebouncedResultSearch] = useState('')
  const [resultBranch, setResultBranch] = useState(superAdmin ? 'All' : adminBranch)
  const [minScore, setMinScore] = useState('')
  const [maxScore, setMaxScore] = useState('')
  const [sort, setSort] = useState<ResultSort>('latest')
  const [connection, setConnection] = useState<'connecting' | 'connected' | 'reconnecting' | 'unavailable'>('connecting')
  const [notification, setNotification] = useState('')
  const [completionAssignmentId, setCompletionAssignmentId] = useState('')
  const [completionRetryAssignmentIds, setCompletionRetryAssignmentIds] = useState<Set<string>>(new Set())
  const [completionNotice, setCompletionNotice] = useState('')
  const [completionError, setCompletionError] = useState('')
  const [studentReview, setStudentReview] = useState<StudentReview | null>(null)
  const [reviewLoading, setReviewLoading] = useState(false)
  const [reviewError, setReviewError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [printRows, setPrintRows] = useState<AdminExamResult[] | null>(null)
  const [printStudent, setPrintStudent] = useState(false)
  const [exportError, setExportError] = useState('')
  const receivedIds = useRef(new Set<string>())
  const resultRequest = useRef(0)

  const loadCards = useCallback(async () => {
    setCardsLoading(true)
    setPageError('')
    try {
      const [testList, assignmentResponse, reportResponse] = await Promise.all([
        mockTestsAPI.getAllAdmin(),
        mockTestAssignmentsAPI.getAdminAssignments(),
        examReportsAPI.list(),
      ])
      setTests(testList)
      setAssignments(assignmentResponse.assignments)
      setReportSummaries(reportResponse.reports)
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Exam reports could not be loaded.')
    } finally {
      setCardsLoading(false)
    }
  }, [])

  useEffect(() => { void loadCards() }, [loadCards])

  const completeTest = async (card: ReportCard, retry = false) => {
    if (!card.assignment || (!retry && card.status !== 'Live') || completionAssignmentId) return
    const assignmentId = card.assignment._id
    if (!retry) {
      const confirmed = window.confirm(
        `Complete "${card.title}" now? Any test currently in progress will be submitted using its saved answers. Every assigned student will receive an individual PDF report and booklet by email. This cannot be undone.`,
      )
      if (!confirmed) return
    }
    setCompletionAssignmentId(assignmentId)
    setCompletionNotice('')
    setCompletionError('')
    try {
      const response = await mockTestAssignmentsAPI.complete(assignmentId)
      setCompletionNotice(
        `${card.title} completed. ${response.emailSummary.queued} student email${response.emailSummary.queued === 1 ? '' : 's'} queued`
        + `${response.emailSummary.skipped ? `; ${response.emailSummary.skipped} skipped` : ''}`
        + `${response.emailSummary.failed ? `; ${response.emailSummary.failed} could not be queued` : ''}.`,
      )
      setCompletionRetryAssignmentIds(previous => {
        const next = new Set(previous)
        if (response.emailSummary.failed) next.add(assignmentId)
        else next.delete(assignmentId)
        return next
      })
      await loadCards()
      setSelected(current => current?.id === card.id
        ? { ...current, assignment: response.assignment, status: 'Completed' }
        : current)
    } catch (error) {
      setCompletionError(error instanceof Error ? error.message : 'The test could not be completed.')
      await loadCards()
    } finally {
      setCompletionAssignmentId('')
    }
  }

  const cards = useMemo(() => {
    const reportById = new Map(reportSummaries.map(report => [report.assignmentId, report]))
    const rows: ReportCard[] = []
    tests.forEach(test => {
      const testAssignments = assignments.filter(assignment => assignment.mockTestId === test._id)
      if (testAssignments.length) {
        testAssignments.forEach(assignment => {
          const reportId = assignment._id
          const report = reportById.get(reportId)
          rows.push({
            id: reportId,
            reportId,
            test,
            assignment,
            title: assignment.mockTestName || test.title,
            subject: assignment.subject || test.subject || 'General',
            branch: assignment.branch || (!superAdmin ? adminBranch : test.branchId === currentAdmin?.branchId ? adminBranch : 'All branches'),
            date: assignment.startDateTime || test.createdAt,
            status: statusFor(test, assignment),
            attempted: report?.appearedStudents ?? 0,
            totalMarks: report?.maximumMarks ?? safeNumber(assignment.totalMarks),
          })
        })
      } else {
        const reportId = `test:${test._id}`
        const report = reportById.get(reportId)
        rows.push({
          id: reportId,
          reportId,
          test,
          title: test.title,
          subject: test.subject || 'General',
          branch: test.branchId === currentAdmin?.branchId ? adminBranch : 'All branches',
          date: test.scheduledDate || test.createdAt,
          status: statusFor(test),
          attempted: report?.appearedStudents ?? 0,
          totalMarks: 0,
        })
      }
    })
    return rows.sort((left, right) => Date.parse(right.date || '') - Date.parse(left.date || ''))
  }, [tests, assignments, reportSummaries, currentAdmin?.branchId, adminBranch])

  const subjects = useMemo(() => [...new Set(cards.map(card => card.subject).filter(Boolean))].sort(), [cards])
  const filteredCards = useMemo(() => {
    const query = testSearch.trim().toLocaleLowerCase()
    return cards.filter(card => {
      const date = Date.parse(card.date || '')
      const from = testDateFrom ? Date.parse(`${testDateFrom}T00:00:00`) : Number.NEGATIVE_INFINITY
      const to = testDateTo ? Date.parse(`${testDateTo}T23:59:59.999`) : Number.POSITIVE_INFINITY
      const dateMatches = !testDateFrom && !testDateTo
        || Number.isFinite(date) && date >= from && date <= to
      return (!query || `${card.title} ${card.subject} ${chaptersFor(card.test)} ${card.branch}`.toLocaleLowerCase().includes(query))
        && (branchFilter === 'All' || card.branch === branchFilter || card.branch === 'All branches')
        && (subjectFilter === 'All' || card.subject === subjectFilter)
        && (statusFilter === 'All' || card.status === statusFilter)
        && dateMatches
    })
  }, [cards, testSearch, branchFilter, subjectFilter, statusFilter, testDateFrom, testDateTo])

  const fetchResults = useCallback(async (page = resultsPage, reportId = selected?.reportId) => {
    if (!reportId) return
    const requestId = ++resultRequest.current
    setResultsLoading(true)
    setResultsError('')
    try {
      const response = await examReportsAPI.getResults(reportId, {
        page,
        pageSize: PAGE_SIZE,
        search: debouncedResultSearch,
        branch: resultBranch === 'All' ? undefined : resultBranch,
        minScore,
        maxScore,
        sort,
      })
      if (requestId !== resultRequest.current) return
      setResults(response.results)
      setTotalResults(response.total)
      setSummary(response.summary)
    } catch (error) {
      if (requestId === resultRequest.current) setResultsError(error instanceof Error ? error.message : 'Student results could not be loaded.')
    } finally {
      if (requestId === resultRequest.current) setResultsLoading(false)
    }
  }, [resultsPage, selected?.reportId, debouncedResultSearch, resultBranch, minScore, maxScore, sort])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedResultSearch(resultSearch.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [resultSearch])

  useEffect(() => {
    setResultsPage(1)
  }, [debouncedResultSearch, resultBranch, minScore, maxScore, sort, selected?.reportId])

  useEffect(() => {
    if (!selected) return
    void fetchResults(resultsPage)
  }, [selected, resultsPage, fetchResults])

  useEffect(() => {
    if (!selected) return
    const source = new EventSource(examReportsAPI.getStreamUrl(
      selected.reportId,
      resultBranch === 'All' ? undefined : resultBranch,
    ), { withCredentials: true })
    setConnection('connecting')
    source.addEventListener('ready', () => {
      setConnection('connected')
      void fetchResults(1)
    })
    source.addEventListener('submission', event => {
      const submission = JSON.parse((event as MessageEvent<string>).data) as {
        id: string
        changeType: 'INSERT' | 'UPDATE'
        name: string
        score: number
        totalMarks: number
        percentage: number
        attemptedAt: string
        branch: string
      }
      const isNewSubmission = !receivedIds.current.has(submission.id)
      if (!isNewSubmission && submission.changeType !== 'UPDATE') return
      receivedIds.current.add(submission.id)
      if (submission.changeType === 'INSERT' && isNewSubmission) {
        setNotification(`${submission.name} submitted ${selected.title} – ${submission.score}/${submission.totalMarks}`)
        window.setTimeout(() => setNotification(''), 5000)
        setReportSummaries(previous => {
          const current = previous.find(report => report.assignmentId === selected.reportId)
          if (current) return previous.map(report => report.assignmentId === selected.reportId
            ? {
              ...report,
              appearedStudents: (report.appearedStudents || 0) + 1,
              averageScore: (((report.averageScore || 0) * (report.appearedStudents || 0)) + submission.score) / ((report.appearedStudents || 0) + 1),
              maximumMarks: submission.totalMarks || report.maximumMarks,
            }
            : report)
          return [...previous, {
            assignmentId: selected.reportId,
            examName: selected.title,
            classBatch: selected.branch,
            completionDate: submission.attemptedAt,
            appearedStudents: 1,
            averageScore: submission.score,
            notYetCompleted: 0,
            isFinal: false,
            maximumMarks: submission.totalMarks,
            status: 'ready',
          }]
        })
      }
      setResultsPage(1)
      void fetchResults(1)
    })
    source.addEventListener('error', () => setConnection('reconnecting'))
    source.onopen = () => setConnection('connected')
    source.onerror = () => setConnection('reconnecting')
    return () => {
      source.close()
      setConnection('unavailable')
    }
  }, [selected?.reportId, selected?.title, resultBranch, fetchResults])

  useEffect(() => {
    receivedIds.current.clear()
    setStudentReview(null)
    setResults([])
    setTotalResults(0)
    setSummary(null)
    setResultsPage(1)
    setResultSearch('')
    setDebouncedResultSearch('')
    setMinScore('')
    setMaxScore('')
    setReviewError('')
  }, [selected?.reportId])

  const selectReport = (card: ReportCard) => {
    receivedIds.current.clear()
    setResultBranch(superAdmin ? 'All' : adminBranch)
    setSelected(card)
    setNotification('')
  }

  const loadAllFilteredResults = async () => {
    if (!selected) return []
    const output: AdminExamResult[] = []
    const pages = Math.ceil(totalResults / PAGE_SIZE)
    for (let page = 1; page <= pages; page += 1) {
      const response = await examReportsAPI.getResults(selected.reportId, {
        page,
        pageSize: PAGE_SIZE,
        search: debouncedResultSearch,
        branch: resultBranch === 'All' ? undefined : resultBranch,
        minScore,
        maxScore,
        sort,
      })
      output.push(...response.results)
    }
    return output
  }

  const downloadCsv = (rows: AdminExamResult[], filename: string) => {
    const headings = ['Student name', 'Email', 'Student ID', 'Branch', 'Marks obtained', 'Total marks', 'Percentage', 'Correct', 'Incorrect', 'Unattempted', 'Submitted at', 'Time taken (seconds)']
    const body = rows.map(result => [
      nameOf(result), emailOf(result), studentIdOf(result), result.branch, result.score, result.totalMarks,
      `${percentage(result).toFixed(1)}%`, result.correct, result.incorrect, result.unanswered,
      reportDate(result.attemptedAt), result.timeSpent,
    ].map(toCsv).join(','))
    const blob = new Blob([`\uFEFF${[headings.map(toCsv).join(','), ...body].join('\r\n')}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const exportCsv = async () => {
    setExporting(true)
    setExportError('')
    try {
      const rows = await loadAllFilteredResults()
      downloadCsv(rows, `${selected?.title || 'exam'}-results.csv`)
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'CSV export failed.')
    } finally {
      setExporting(false)
    }
  }

  const exportExcel = async () => {
    setExporting(true)
    setExportError('')
    try {
      const rows = await loadAllFilteredResults()
      const ExcelJS = await import('exceljs')
      const workbook = new ExcelJS.Workbook()
      const worksheet = workbook.addWorksheet('Student results')
      worksheet.columns = [
        { header: 'Student name', key: 'name', width: 26 },
        { header: 'Email', key: 'email', width: 32 },
        { header: 'Student ID', key: 'studentId', width: 20 },
        { header: 'Branch', key: 'branch', width: 16 },
        { header: 'Marks obtained', key: 'score', width: 16 },
        { header: 'Total marks', key: 'totalMarks', width: 14 },
        { header: 'Percentage', key: 'percentage', width: 14 },
        { header: 'Correct', key: 'correct', width: 12 },
        { header: 'Incorrect', key: 'incorrect', width: 12 },
        { header: 'Unattempted', key: 'unanswered', width: 14 },
        { header: 'Submitted at', key: 'submittedAt', width: 26 },
        { header: 'Time taken (seconds)', key: 'timeSpent', width: 20 },
      ]
      worksheet.addRows(rows.map(result => ({
        name: nameOf(result), email: emailOf(result), studentId: studentIdOf(result), branch: result.branch,
        score: result.score, totalMarks: result.totalMarks, percentage: `${percentage(result).toFixed(1)}%`,
        correct: result.correct ?? 0, incorrect: result.incorrect ?? 0, unanswered: result.unanswered ?? 0,
        submittedAt: reportDate(result.attemptedAt), timeSpent: result.timeSpent,
      })))
      worksheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
      worksheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF272766' } }
      const buffer = await workbook.xlsx.writeBuffer()
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${selected?.title || 'exam'}-results.xlsx`
      anchor.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Excel export failed.')
    } finally {
      setExporting(false)
    }
  }

  const exportPdf = async () => {
    setExporting(true)
    setExportError('')
    try {
      const allRows = await loadAllFilteredResults()
      setPrintRows(allRows)
      window.setTimeout(() => window.print(), 50)
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'PDF report could not be prepared.')
    } finally {
      setExporting(false)
    }
  }

  useEffect(() => {
    if (!printRows) return
    const clearPrintRows = () => setPrintRows(null)
    window.addEventListener('afterprint', clearPrintRows, { once: true })
    return () => window.removeEventListener('afterprint', clearPrintRows)
  }, [printRows])

  const openStudent = async (result: AdminExamResult) => {
    setReviewLoading(true)
    setReviewError('')
    setStudentReview(null)
    try {
      const review = await testsAPI.getReview(result._id)
      setStudentReview({ result: review.result, questions: review.questions })
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : 'Student detail could not be loaded.')
    } finally {
      setReviewLoading(false)
    }
  }

  const downloadStudentCsv = () => {
    if (!studentReview) return
    const reviewResult = studentReview.result
    const result = results.find(item => item._id === reviewResult._id)
    if (result) downloadCsv([result], `${nameOf(result).replace(/[^a-z0-9-]/gi, '-')}-result.csv`)
  }

  const downloadStudentPdf = () => {
    if (!studentReview) return
    setPrintStudent(true)
    window.setTimeout(() => window.print(), 50)
  }

  useEffect(() => {
    if (!printStudent) return
    const clearPrintStudent = () => setPrintStudent(false)
    window.addEventListener('afterprint', clearPrintStudent, { once: true })
    return () => window.removeEventListener('afterprint', clearPrintStudent)
  }, [printStudent])

  const questionCounts = (review: StudentReview) => review.questions.reduce((counts, question) => {
    const answer = review.result.answers?.[question._id]
    if (answer === undefined || answer === null) counts.unattempted += 1
    else if (Number(answer) === Number(question.correctIndex)) counts.correct += 1
    else counts.incorrect += 1
    return counts
  }, { correct: 0, incorrect: 0, unattempted: 0 })

  const maxPages = Math.max(1, Math.ceil(totalResults / PAGE_SIZE))
  const visibleResults = printRows || results
  const reviewedRow = studentReview ? results.find(item => item._id === studentReview.result._id) : undefined
  const studentPassThreshold = passingThreshold(selected?.test)

  return (
    <section className={`aer-page aer-dashboard${printStudent ? ' aer-dashboard--student-print' : ''}`}>
      <header className="aer-page-header">
        <div>
          <p className="aer-eyebrow"><BookOpen size={14} /> CETNOVA · EXAM INTELLIGENCE</p>
          <h1>Exam Reports &amp; Results</h1>
          <p>Track every test, monitor live submissions and review student performance.</p>
        </div>
        {selected && (
          <button type="button" className="aer-button aer-button--light" onClick={() => {
            setSelected(null)
            setStudentReview(null)
          }}>
            <ArrowLeft size={15} /> Latest tests
          </button>
        )}
      </header>

      {pageError && <div className="aer-message aer-message--error" role="alert"><CircleAlert size={16} />{pageError}<button onClick={() => void loadCards()}>Retry</button></div>}
      {completionNotice && <div className="aer-message aer-message--success" role="status"><CheckCircle2 size={16} />{completionNotice}<button onClick={() => setCompletionNotice('')}>Dismiss</button></div>}
      {completionError && <div className="aer-message aer-message--error" role="alert"><CircleAlert size={16} />{completionError}<button onClick={() => setCompletionError('')}>Dismiss</button></div>}

      {!selected ? (
        <section className="aer-tests">
          <div className="aer-section-title">
            <div><h2>Latest Tests</h2><p>Recently conducted, live and scheduled examinations.</p></div>
            <span className="aer-count">{filteredCards.length}</span>
          </div>
          <div className="aer-tests-toolbar">
            <label className="aer-search"><Search size={16} /><input value={testSearch} onChange={event => setTestSearch(event.target.value)} placeholder="Search tests, subjects or branches" /></label>
            <select value={branchFilter} onChange={event => setBranchFilter(event.target.value)} disabled={!superAdmin} aria-label="Filter tests by branch">
              {superAdmin && <option value="All">All branches</option>}
              {BRANCHES.map(branch => <option key={branch}>{branch}</option>)}
            </select>
            <select value={subjectFilter} onChange={event => setSubjectFilter(event.target.value)} aria-label="Filter tests by subject">
              <option value="All">All subjects</option>
              {subjects.map(subject => <option key={subject}>{subject}</option>)}
            </select>
            <select value={statusFilter} onChange={event => setStatusFilter(event.target.value as 'All' | TestStatus)} aria-label="Filter tests by status">
              <option value="All">All statuses</option><option>Live</option><option>Completed</option><option>Scheduled</option>
            </select>
            <label className="aer-date-filter"><CalendarDays size={14} /><input type="date" value={testDateFrom} onChange={event => setTestDateFrom(event.target.value)} aria-label="Tests from date" /></label>
            <label className="aer-date-filter"><span>to</span><input type="date" value={testDateTo} onChange={event => setTestDateTo(event.target.value)} aria-label="Tests to date" /></label>
          </div>
          {cardsLoading ? (
            <div className="aer-test-grid" aria-label="Loading latest tests">{[0, 1, 2, 3].map(index => <div className="aer-test-skeleton" key={index}><i /><i /><i /><i /></div>)}</div>
          ) : filteredCards.length ? (
            <div className="aer-test-grid">
              {filteredCards.map(card => (
                <div className="aer-test-card-item" key={card.id}>
                  <button type="button" className="aer-test-card" onClick={() => selectReport(card)}>
                    <div className="aer-test-card-top"><span className={`aer-test-status aer-test-status--${card.status.toLowerCase()}`}>{card.status === 'Live' && <i />}{card.status}</span><span>{card.branch}</span></div>
                    <h3>{card.title}</h3>
                    <p>{card.subject}{chaptersFor(card.test) ? ` · ${chaptersFor(card.test)}` : ''}{card.test.config?.category ? ` · ${String(card.test.config.category)}` : ''}</p>
                    <div className="aer-test-meta">
                      <span><Users size={15} />{card.attempted.toLocaleString()} attempted</span>
                      <span><CalendarDays size={15} />{reportDate(card.date)}</span>
                    </div>
                    <div className="aer-test-card-footer"><span>{card.totalMarks ? `${card.totalMarks} marks` : `${card.test.questions} questions`}</span><span>Open report <ChevronRight size={14} /></span></div>
                  </button>
                  {card.assignment && <div className="aer-complete-test">
                    <span>{card.status === 'Completed' ? 'Test completed' : 'Complete test'}</span>
                    <label className="aer-switch">
                      <input
                        type="checkbox"
                        checked={card.status === 'Completed'}
                        disabled={card.status !== 'Live' || Boolean(completionAssignmentId)}
                        aria-label={`Complete ${card.title}`}
                        onChange={() => void completeTest(card)}
                      />
                      <i aria-hidden="true" />
                    </label>
                    {completionAssignmentId === card.assignment._id && <small role="status">Completing…</small>}
                    {completionRetryAssignmentIds.has(card.assignment._id) && completionAssignmentId !== card.assignment._id
                      && <button type="button" className="aer-retry-completion" onClick={() => void completeTest(card, true)}>Retry email queue</button>}
                  </div>}
                </div>
              ))}
            </div>
          ) : (
            <div className="aer-empty-state"><BookOpen size={24} /><strong>No tests match these filters</strong><span>Try changing the search or filters to see available examinations.</span></div>
          )}
        </section>
      ) : (
        <div className="aer-detail-view">
          <div className="aer-report-heading">
            <div>
              <div className="aer-report-title-line"><h2>{selected.title}</h2><span className={`aer-test-status aer-test-status--${selected.status.toLowerCase()}`}>{selected.status === 'Live' && <i />}{selected.status}</span></div>
              <p>{selected.subject} <span>·</span> {selected.branch} <span>·</span> {reportDate(selected.date)}</p>
            </div>
            <div className={`aer-connection aer-connection--${connection}`}><Radio size={14} />{connection === 'connected' ? 'Realtime connected' : connection === 'connecting' ? 'Connecting realtime' : connection === 'reconnecting' ? 'Reconnecting' : 'Realtime unavailable'}</div>
          </div>

          {notification && <div className="aer-live-notification" role="status"><CheckCircle2 size={16} />{notification}<button aria-label="Dismiss notification" onClick={() => setNotification('')}><X size={15} /></button></div>}
          {resultsError && <div className="aer-message aer-message--error" role="alert">{resultsError}<button onClick={() => void fetchResults(resultsPage)}>Retry</button></div>}

          <div className="aer-stat-grid">
            {[
              { label: 'Students attempted', value: summary?.appeared ?? totalResults, icon: Users, tone: 'violet' },
              { label: 'Average score', value: summary?.averageScore == null ? '—' : `${summary.averageScore.toFixed(1)} / ${summary.maximumMarks}`, icon: ArrowDownWideNarrow, tone: 'blue' },
              { label: 'Highest score', value: summary?.highestScore == null ? '—' : `${summary.highestScore} / ${summary.maximumMarks}`, icon: ArrowUpWideNarrow, tone: 'green' },
              { label: 'Lowest score', value: summary?.lowestScore == null ? '—' : `${summary.lowestScore} / ${summary.maximumMarks}`, icon: CircleAlert, tone: 'amber' },
            ].map(stat => {
              const Icon = stat.icon
              return <article className={`aer-stat aer-stat--${stat.tone}`} key={stat.label}><span className="aer-stat-icon"><Icon size={18} /></span><span className="aer-stat-label">{stat.label}</span><strong>{stat.value}</strong></article>
            })}
          </div>

          <div className="aer-results-toolbar">
            <label className="aer-search"><Search size={16} /><input value={resultSearch} onChange={event => setResultSearch(event.target.value)} placeholder="Search student name, email or ID" /></label>
            <select value={sort} onChange={event => setSort(event.target.value as ResultSort)} aria-label="Sort student results">
              <option value="latest">Latest submission</option><option value="highest">Highest score</option><option value="lowest">Lowest score</option><option value="name">Student name A–Z</option>
            </select>
            <select value={resultBranch} onChange={event => setResultBranch(event.target.value)} disabled={!superAdmin} aria-label="Filter results by branch">
              {superAdmin && <option value="All">All branches</option>}
              {BRANCHES.map(branch => <option key={branch}>{branch}</option>)}
            </select>
            <input className="aer-score-input" type="number" min="0" placeholder="Min score" value={minScore} onChange={event => setMinScore(event.target.value)} aria-label="Minimum score" />
            <input className="aer-score-input" type="number" min="0" placeholder="Max score" value={maxScore} onChange={event => setMaxScore(event.target.value)} aria-label="Maximum score" />
          </div>

          <div className="aer-export-bar">
            <span>{totalResults.toLocaleString()} student result{totalResults === 1 ? '' : 's'}{debouncedResultSearch || minScore || maxScore ? ' matching filters' : ''}</span>
            <div>
              <button type="button" className="aer-button aer-button--light" onClick={() => void exportPdf()} disabled={exporting || totalResults === 0}><Download size={14} />PDF</button>
              <button type="button" className="aer-button aer-button--light" onClick={() => void exportExcel()} disabled={exporting || totalResults === 0}><FileSpreadsheet size={14} />Excel</button>
              <button type="button" className="aer-button aer-button--light" onClick={() => void exportCsv()} disabled={exporting || totalResults === 0}><FileText size={14} />CSV</button>
            </div>
          </div>
          {exportError && <div className="aer-message aer-message--error" role="alert">{exportError}<button onClick={() => setExportError('')}>Dismiss</button></div>}

          <div className="aer-results-table-wrap">
            <table className="aer-results-table">
              <thead><tr><th>Student information</th><th>Branch</th><th>Marks</th><th>Percentage</th><th>Correct</th><th>Incorrect</th><th>Unattempted</th><th>Submitted</th><th>Time taken</th></tr></thead>
              <tbody>
                {resultsLoading && results.length === 0 ? Array.from({ length: 5 }, (_, index) => <tr className="aer-table-skeleton" key={index}><td colSpan={9}><i /><i /><i /></td></tr>) : null}
                {!resultsLoading && results.length === 0 ? <tr><td colSpan={9}><div className="aer-empty-state aer-empty-state--compact"><Users size={22} /><strong>No students have attempted this test yet</strong><span>New submissions will appear here automatically.</span></div></td></tr> : null}
                {visibleResults.map(result => <tr className="aer-result-row" key={result._id} tabIndex={0} onClick={() => { if (!printRows) void openStudent(result) }} onKeyDown={event => { if (!printRows && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); void openStudent(result) } }}>
                  <td><strong>{nameOf(result)}</strong><small>{emailOf(result)}</small><small>ID: {studentIdOf(result)}</small></td>
                  <td>{result.branch || '—'}</td>
                  <td><strong>{result.score}</strong> / {result.totalMarks}</td>
                  <td><span className={`aer-score-pill ${percentage(result) >= (studentPassThreshold ?? 50) ? 'is-passing' : 'is-low'}`}>{percentage(result).toFixed(1)}%{studentPassThreshold !== null ? ` · ${percentage(result) >= studentPassThreshold ? 'Pass' : 'Fail'}` : ''}</span></td>
                  <td>{result.correct ?? '—'}</td><td>{result.incorrect ?? '—'}</td><td>{result.unanswered ?? '—'}</td>
                  <td>{reportDate(result.attemptedAt)}</td><td><Clock3 size={13} /> {Math.floor(result.timeSpent / 60)}m {result.timeSpent % 60}s</td>
                </tr>)}
              </tbody>
            </table>
          </div>
          <footer className="aer-pagination">
            <span>Showing {totalResults ? (resultsPage - 1) * PAGE_SIZE + 1 : 0}–{Math.min(resultsPage * PAGE_SIZE, totalResults)} of {totalResults.toLocaleString()}</span>
            <div><button type="button" aria-label="Previous results page" disabled={resultsPage <= 1 || resultsLoading} onClick={() => setResultsPage(page => Math.max(1, page - 1))}><ChevronLeft size={16} /></button><strong>Page {resultsPage} of {maxPages}</strong><button type="button" aria-label="Next results page" disabled={resultsPage >= maxPages || resultsLoading} onClick={() => setResultsPage(page => Math.min(maxPages, page + 1))}><ChevronRight size={16} /></button></div>
          </footer>

          {reviewLoading && <div className="aer-review-modal"><div className="aer-review-card aer-review-loading"><LoaderCircle className="aer-spin" size={24} />Loading student report…</div></div>}
          {reviewError && <div className="aer-message aer-message--error" role="alert">{reviewError}<button onClick={() => setReviewError('')}>Dismiss</button></div>}
          {studentReview && (
            <div className="aer-review-modal" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setStudentReview(null) }}>
              <article className="aer-review-card">
                <header className="aer-review-header"><div><p className="aer-eyebrow">INDIVIDUAL STUDENT REPORT</p><h2>{typeof studentReview.result.userId === 'object' ? studentReview.result.userId.name : nameOf(reviewedRow || results[0])}</h2><p>{emailOf(reviewedRow || results[0])}</p></div><div className="aer-review-actions"><button type="button" className="aer-button aer-button--light" onClick={downloadStudentCsv}><Download size={14} />Download CSV</button><button type="button" className="aer-button aer-button--light" onClick={downloadStudentPdf}><Download size={14} />Download PDF</button><button type="button" className="aer-icon-button" aria-label="Close student report" onClick={() => setStudentReview(null)}><X size={18} /></button></div></header>
                <div className="aer-student-profile">
                  <span><small>Student ID</small><strong>{studentIdOf(reviewedRow || results[0])}</strong></span>
                  <span><small>Branch</small><strong>{reviewedRow?.branch || '—'}</strong></span>
                  <span><small>Test</small><strong>{selected.title}</strong></span>
                </div>
                <div className="aer-review-overview">
                  <div><span>Score</span><strong>{studentReview.result.score} / {studentReview.result.totalMarks}</strong></div>
                  <div><span>Final percentage</span><strong>{percentage(studentReview.result).toFixed(1)}%</strong></div>
                  <div><span>Submitted</span><strong>{reportDate(studentReview.result.attemptedAt)}</strong></div>
                  <div><span>Time taken</span><strong>{Math.floor((studentReview.result.duration || 0) / 60)}m {(studentReview.result.duration || 0) % 60}s</strong></div>
                  <div><span>Correct / incorrect</span><strong>{studentReview.result.correct ?? 0} / {studentReview.result.incorrect ?? 0}</strong></div>
                  <div><span>Unattempted</span><strong>{studentReview.result.unanswered ?? 0}</strong></div>
                  {studentPassThreshold !== null && <div><span>Pass / fail ({studentPassThreshold}%)</span><strong>{percentage(studentReview.result) >= studentPassThreshold ? 'Pass' : 'Fail'}</strong></div>}
                </div>
                <div className="aer-review-subjects"><h3>Subject-wise performance</h3>{studentReview.result.subjectWiseScores?.length ? studentReview.result.subjectWiseScores.map(subject => <div key={subject.subject}><span>{subject.subject}</span><strong>{subject.score} / {subject.maxScore}</strong><span>{safeNumber(subject.percentage).toFixed(1)}%</span></div>) : <p>No subject breakdown is available for this result.</p>}</div>
                <div className="aer-review-questions"><h3>Question-wise analysis <small>{questionCounts(studentReview).correct} correct · {questionCounts(studentReview).incorrect} incorrect · {questionCounts(studentReview).unattempted} skipped</small></h3>
                  {studentReview.questions.map((question, index) => {
                    const answer = studentReview.result.answers?.[question._id]
                    const answered = answer !== undefined && answer !== null
                    const correct = answered && Number(answer) === Number(question.correctIndex)
                    return <div className={`aer-review-question ${correct ? 'is-correct' : answered ? 'is-incorrect' : 'is-unattempted'}`} key={question._id}>
                      <div><strong>Q{index + 1} · {question.subject || 'General'}</strong><span>{question.chapter || question.topic || 'Topic unavailable'}</span><p>{question.text}</p></div>
                      <div className="aer-answer-summary"><span>Your answer: {answered ? question.options[Number(answer)] || `Option ${Number(answer) + 1}` : 'Unattempted'}</span><span>Correct answer: {question.options[question.correctIndex] || `Option ${question.correctIndex + 1}`}</span><small>Question time: {studentReview.result.questionTimeSpent?.[question._id] === undefined ? 'Not recorded' : `${studentReview.result.questionTimeSpent[question._id]}s`}</small></div>
                    </div>
                  })}
                </div>
              </article>
            </div>
          )}
        </div>
      )}
      {printRows && <div className="aer-print-only"><h1>{selected?.title} — Student Results</h1><p>{printRows.length} matching students · generated {reportDate(new Date().toISOString())}</p></div>}
      {printStudent && studentReview && <div className="aer-print-only aer-student-print">
        <h1>{selected?.title} · Individual Student Report</h1>
        <p>{nameOf(reviewedRow || results[0])} · {emailOf(reviewedRow || results[0])} · ID {studentIdOf(reviewedRow || results[0])}</p>
        <p>Branch: {reviewedRow?.branch || '—'} · Submitted: {reportDate(studentReview.result.attemptedAt)}</p>
        <h2>Performance</h2>
        <p>Score: {studentReview.result.score}/{studentReview.result.totalMarks} · Percentage: {percentage(studentReview.result).toFixed(1)}% · Time: {Math.floor((studentReview.result.duration || 0) / 60)}m {(studentReview.result.duration || 0) % 60}s</p>
        {studentPassThreshold !== null && <p>Passing threshold: {studentPassThreshold}% · Result: {percentage(studentReview.result) >= studentPassThreshold ? 'Pass' : 'Fail'}</p>}
        <p>Correct: {studentReview.result.correct ?? 0} · Incorrect: {studentReview.result.incorrect ?? 0} · Unattempted: {studentReview.result.unanswered ?? 0}</p>
        <h2>Subject-wise performance</h2>
        {studentReview.result.subjectWiseScores?.map(subject => <p key={subject.subject}>{subject.subject}: {subject.score}/{subject.maxScore} ({safeNumber(subject.percentage).toFixed(1)}%)</p>)}
        <h2>Question-wise analysis</h2>
        {studentReview.questions.map((question, index) => {
          const answer = studentReview.result.answers?.[question._id]
          const answered = answer !== undefined && answer !== null
          const questionTime = studentReview.result.questionTimeSpent?.[question._id]
          return <div key={question._id} className="aer-student-print-question">
            <strong>Q{index + 1} · {question.subject || 'General'} · {answered && Number(answer) === Number(question.correctIndex) ? 'Correct' : answered ? 'Incorrect' : 'Unattempted'}</strong>
            <p>{question.text}</p>
            <p>Your answer: {answered ? question.options[Number(answer)] || `Option ${Number(answer) + 1}` : 'Unattempted'} · Correct answer: {question.options[question.correctIndex] || `Option ${question.correctIndex + 1}`}</p>
            <p>Time spent: {questionTime === undefined ? 'Not recorded' : `${questionTime}s`}</p>
          </div>
        })}
      </div>}
    </section>
  )
}

interface TeacherExamResultSummary {
  appeared: number
  averageScore: number | null
  highestScore: number | null
  lowestScore: number | null
  maximumMarks: number
}
