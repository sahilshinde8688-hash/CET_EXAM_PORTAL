const express = require('express')
const db = require('../services/dbService')
const { createTeacherExamReport } = require('../services/teacherExamReport')
const { protect, adminOnly } = require('../middleware/auth')
const { apiLimiter } = require('../middleware/rateLimit')
const { validateCsrfToken } = require('../middleware/csrf')
const { getAuthorizedAdminBranch } = require('../utils/adminRoles')

const router = express.Router()
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const STANDALONE_REPORT_ID_RE = /^test:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i
const isClosed = (assignment, now = Date.now()) => assignment.schedulingStatus === 'expired'
  || Date.parse(assignment.endDateTime) <= now

const canAccessBranch = (req, record) => {
  const authorizedBranch = getAuthorizedAdminBranch(req.user)
  if (!authorizedBranch) return true
  if (record?.branch) return record.branch === authorizedBranch
  if (record?.branchId && req.user?.branchId) return record.branchId === req.user.branchId
  return false
}

const canAccessAssignment = async (req, assignment, studentBranches) => {
  const authorizedBranch = getAuthorizedAdminBranch(req.user)
  if (!authorizedBranch) return true
  if (assignment.branch && assignment.branch !== authorizedBranch) return false
  if (!Array.isArray(assignment.studentIds) || assignment.studentIds.length === 0) return false
  const branches = studentBranches || await db.getUserBranchesByIds(assignment.studentIds)
  return assignment.studentIds.every(studentId => branches[String(studentId)] === authorizedBranch)
}

router.use(protect, adminOnly)

const getReportContext = async (req, reportId) => {
  const standaloneMatch = String(reportId).match(STANDALONE_REPORT_ID_RE)
  if (standaloneMatch) {
    const test = await db.getMockTestById(standaloneMatch[1])
    if (!test || !canAccessBranch(req, test)) return null
    return { test, assignment: null }
  }
  if (!UUID_RE.test(reportId)) return null
  const assignment = await db.getMockTestAssignmentById(reportId)
  if (!assignment || assignment.status !== 'active' || assignment.visibility === 'draft') return null
  if (!await canAccessAssignment(req, assignment)) return null
  const test = await db.getMockTestById(assignment.mockTestId)
  if (!test) return null
  return { test, assignment }
}

router.get('/:assignmentId/results', apiLimiter, async (req, res) => {
  try {
    const context = await getReportContext(req, req.params.assignmentId)
    if (!context) return res.status(404).json({ success: false, message: 'Examination report not found.' })

    const requestedBranch = typeof req.query.branch === 'string' ? req.query.branch : undefined
    const authorizedBranch = getAuthorizedAdminBranch(req.user)
    if (authorizedBranch && requestedBranch && requestedBranch !== authorizedBranch) {
      return res.status(403).json({ success: false, message: 'Access denied: results belong to another branch.' })
    }

    const pageValue = Number(req.query.page)
    const pageSizeValue = Number(req.query.pageSize)
    const minScore = req.query.minScore === '' ? undefined : Number(req.query.minScore)
    const maxScore = req.query.maxScore === '' ? undefined : Number(req.query.maxScore)
    const validSorts = new Set(['latest', 'oldest', 'highest', 'lowest', 'name'])
    const resultPage = await db.getExamReportResultsPage({
      mockTestId: context.test._id,
      testName: context.test.title,
      assignmentId: context.assignment?._id,
      branch: authorizedBranch || requestedBranch,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      minScore: Number.isFinite(minScore) ? minScore : undefined,
      maxScore: Number.isFinite(maxScore) ? maxScore : undefined,
      fromDate: typeof req.query.fromDate === 'string' ? req.query.fromDate : undefined,
      toDate: typeof req.query.toDate === 'string' ? req.query.toDate : undefined,
      sort: validSorts.has(String(req.query.sort)) ? String(req.query.sort) : 'latest',
      page: Number.isInteger(pageValue) && pageValue > 0 ? pageValue : 1,
      pageSize: Number.isInteger(pageSizeValue) && pageSizeValue > 0 ? Math.min(pageSizeValue, 100) : 25,
    })
    return res.json({ success: true, ...resultPage })
  } catch (error) {
    console.error('[exam-report] Could not load paginated student results:', error)
    return res.status(500).json({ success: false, message: 'Student results could not be loaded.' })
  }
})

router.get('/:assignmentId/stream', apiLimiter, async (req, res) => {
  let channel
  let heartbeat
  let closed = false
  const send = (event, data) => {
    if (!closed && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  try {
    const context = await getReportContext(req, req.params.assignmentId)
    if (!context) return res.status(404).json({ success: false, message: 'Examination report not found.' })
    if (req.query.branch && getAuthorizedAdminBranch(req.user)
      && req.query.branch !== getAuthorizedAdminBranch(req.user)) {
      return res.status(403).json({ success: false, message: 'Access denied: results belong to another branch.' })
    }

    res.status(200)
    res.set({
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream',
      'X-Accel-Buffering': 'no',
    })
    res.flushHeaders()
    const processChange = async payload => {
      const row = payload.new
      if (!row?.id || (
        String(row.mock_test_id || '') !== String(context.test._id)
        && !(row.mock_test_id == null && row.test_name === context.test.title)
      )) return
      try {
        const student = await db.findUserById(String(row.user_id))
        if (!student || (getAuthorizedAdminBranch(req.user) && student.branch !== getAuthorizedAdminBranch(req.user))) return
        if (context.assignment) {
          if (!row.mock_test_attempt_id) return
          const attempt = await db.getMockTestAttemptById(String(row.mock_test_attempt_id))
          if (!attempt || String(attempt.assignmentId) !== String(context.assignment._id)
            || String(attempt.mockTestId) !== String(context.test._id)
            || String(attempt.studentId) !== String(row.user_id)
            || !['submitted', 'expired'].includes(attempt.status)) return
        }
        send('submission', {
          id: String(row.id),
          changeType: payload.eventType,
          name: student.name || 'Student',
          score: Number(row.score) || 0,
          totalMarks: Number(row.total_marks) || 0,
          percentage: Number(row.total_marks) > 0
            ? Math.round((Number(row.score) / Number(row.total_marks)) * 1000) / 10
            : 0,
          attemptedAt: row.attempted_at,
          branch: student.branch || '',
        })
      } catch (error) {
        console.error('[exam-report] Could not verify a realtime result event:', error)
      }
    }
    channel = db.subscribeToTestResults(processChange, (status, error) => {
      if (status === 'SUBSCRIBED') send('ready', { connected: true })
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        send('error', { message: 'Realtime connection failed. Reconnecting…' })
        if (error) console.error('[exam-report] Realtime subscription failed:', error.message)
      }
    })

    heartbeat = setInterval(() => send('ping', { at: Date.now() }), 25000)
    req.on('close', () => {
      closed = true
      if (heartbeat) clearInterval(heartbeat)
      if (channel) void db.removeTestResultsSubscription(channel)
    })
  } catch (error) {
    if (heartbeat) clearInterval(heartbeat)
    if (channel) void db.removeTestResultsSubscription(channel)
    console.error('[exam-report] Could not establish realtime results stream:', error)
    if (!res.headersSent) return res.status(500).json({ success: false, message: 'Realtime results could not be started.' })
    res.end()
  }
})

const loadStandaloneReport = async (testId, now = new Date(), { summaryOnly = false } = {}) => {
  const source = await db.getStandaloneMockTestReportSource(testId, { summaryOnly })
  if (!source || source.results.length === 0) return null

  const resultQuestionIds = source.results.flatMap(result => result.questionIds || [])
  const questionIds = source.test.questionIds?.length
    ? source.test.questionIds.map(String)
    : [...new Set(resultQuestionIds.map(String))]
  const test = { ...source.test, questionIds }
  const questions = !summaryOnly && questionIds.length
    ? await db.getQuestions({ ids: questionIds }, { isAdmin: true })
    : []
  if (!summaryOnly && questions.length !== questionIds.length) {
    throw Object.assign(new Error('Some examination questions are no longer available for accurate analysis.'), { status: 409 })
  }
  const resultDates = source.results
    .map(result => Date.parse(result.attemptedAt))
    .filter(Number.isFinite)
  const firstResultAt = resultDates.length ? new Date(Math.min(...resultDates)).toISOString() : now.toISOString()
  const lastResultAt = resultDates.length ? new Date(Math.max(...resultDates)).toISOString() : now.toISOString()
  const studentIds = [...new Set(source.attempts.map(attempt => String(attempt.studentId)))]
  const assignment = {
    _id: `test:${testId}`,
    mockTestName: test.title,
    assignedTo: 'all',
    studentIds,
    branch: 'All test takers',
    examType: test.examType || test.subject,
    startDateTime: firstResultAt,
    endDateTime: lastResultAt,
    duration: test.duration,
    schedulingStatus: 'active',
    isStandalone: true,
  }
  return createTeacherExamReport({ ...source, assignment, test, questions, now, summaryOnly })
}

const loadReport = async (assignmentId, now = new Date(), { summaryOnly = false } = {}) => {
  const standaloneMatch = String(assignmentId).match(STANDALONE_REPORT_ID_RE)
  if (standaloneMatch) return loadStandaloneReport(standaloneMatch[1], now, { summaryOnly })
  const source = await db.getTeacherExamReportSource(assignmentId, { summaryOnly })
  if (!source) return null
  const test = await db.getMockTestById(source.assignment.mockTestId)
  if (!test) throw Object.assign(new Error('The examination definition could not be found.'), { status: 409 })
  const questions = !summaryOnly && test.questionIds?.length
    ? await db.getQuestions({ ids: test.questionIds }, { isAdmin: true })
    : []
  if (!summaryOnly && questions.length !== (test.questionIds || []).length) {
    throw Object.assign(new Error('Some examination questions are no longer available for accurate analysis.'), { status: 409 })
  }
  return createTeacherExamReport({ ...source, test, questions, now, summaryOnly })
}

router.get('/', apiLimiter, async (req, res) => {
  try {
    const now = new Date()
    const authorizedBranch = getAuthorizedAdminBranch(req.user)
    const allAssignments = await db.getMockTestAssignments()
    const candidateAssignments = allAssignments
      .filter(assignment => assignment.status === 'active'
        && assignment.visibility !== 'draft'
        && (isClosed(assignment, now.getTime()) || Date.parse(assignment.startDateTime) <= now.getTime()))
    const studentBranches = authorizedBranch
      ? await db.getUserBranchesByIds(candidateAssignments
        .filter(assignment => !assignment.branch || assignment.branch === authorizedBranch)
        .flatMap(assignment => assignment.studentIds || []))
      : null
    const assignments = []
    for (const assignment of candidateAssignments) {
      if (await canAccessAssignment(req, assignment, studentBranches)) assignments.push(assignment)
      if (assignments.length >= 50) break
    }
    const assignedTestIds = new Set(allAssignments
      .filter(assignment => assignment.status === 'active')
      .map(assignment => String(assignment.mockTestId)))
    const standaloneTests = (await db.getMockTests(authorizedBranch ? { branch: authorizedBranch } : {}))
      .filter(test => !assignedTestIds.has(String(test._id)))
      .slice(0, 50)
    const reports = await Promise.all([
      ...assignments.map(assignment => loadReport(assignment._id, now, { summaryOnly: true })),
      ...standaloneTests.map(test => loadStandaloneReport(test._id, now, { summaryOnly: true })),
    ])
    return res.json({
      success: true,
      reports: reports.filter(report => report && report.status !== 'upcoming').map(report => ({
        assignmentId: report.assignmentId,
        examName: report.exam?.name || report.examName,
        classBatch: report.exam?.classBatch || report.classBatch,
        completionDate: report.isFinal
          ? report.exam?.endDateTime || report.completionDate
          : report.generatedAt || report.completionDate,
        appearedStudents: report.summary?.appeared ?? report.appearedStudents,
        averageScore: report.summary?.averageScore ?? report.averageScore,
        notYetCompleted: report.summary?.notYetCompleted ?? report.notYetCompleted ?? 0,
        isFinal: report.isFinal === true,
        maximumMarks: report.exam?.maximumMarks ?? null,
        status: report.status,
      })),
    })
  } catch (error) {
    console.error('[exam-report] Could not list completed examination reports:', error)
    return res.status(500).json({ success: false, message: 'Examination reports could not be loaded.' })
  }
})

router.get('/:assignmentId', apiLimiter, async (req, res) => {
  try {
    const isStandalone = STANDALONE_REPORT_ID_RE.test(req.params.assignmentId)
    if (!UUID_RE.test(req.params.assignmentId) && !isStandalone) {
      return res.status(400).json({ success: false, message: 'Invalid examination report ID.' })
    }
    if (!isStandalone) {
      const assignment = await db.getMockTestAssignmentById(req.params.assignmentId)
      if (!assignment || assignment.status !== 'active' || assignment.visibility === 'draft') {
        return res.status(404).json({ success: false, message: 'Examination report not found.' })
      }
      if (!await canAccessAssignment(req, assignment)) {
        return res.status(403).json({ success: false, message: 'Access denied: report belongs to another branch.' })
      }
    } else {
      const testId = req.params.assignmentId.slice('test:'.length)
      const test = await db.getMockTestById(testId)
      if (!test || !canAccessBranch(req, test)) {
        return res.status(403).json({ success: false, message: 'Access denied: report belongs to another branch.' })
      }
    }
    const report = await loadReport(req.params.assignmentId)
    if (!report) return res.status(404).json({ success: false, message: 'Examination report not found.' })
    return res.json({ success: true, report })
  } catch (error) {
    console.error('[exam-report] Could not generate examination report:', error)
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'The examination report could not be generated.',
    })
  }
})

router.post('/:assignmentId/regenerate', validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const isStandalone = STANDALONE_REPORT_ID_RE.test(req.params.assignmentId)
    if (!UUID_RE.test(req.params.assignmentId) && !isStandalone) {
      return res.status(400).json({ success: false, message: 'Invalid examination report ID.' })
    }
    if (!isStandalone) {
      const assignment = await db.getMockTestAssignmentById(req.params.assignmentId)
      if (!assignment || assignment.status !== 'active' || assignment.visibility === 'draft') {
        return res.status(404).json({ success: false, message: 'Examination report not found.' })
      }
      if (!await canAccessAssignment(req, assignment)) {
        return res.status(403).json({ success: false, message: 'Access denied: report belongs to another branch.' })
      }
    } else {
      const testId = req.params.assignmentId.slice('test:'.length)
      const test = await db.getMockTestById(testId)
      if (!test || !canAccessBranch(req, test)) {
        return res.status(403).json({ success: false, message: 'Access denied: report belongs to another branch.' })
      }
    }
    const report = await loadReport(req.params.assignmentId)
    if (!report) return res.status(404).json({ success: false, message: 'Examination report not found.' })
    return res.json({ success: true, report })
  } catch (error) {
    console.error('[exam-report] Could not regenerate examination report:', error)
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'The examination report could not be regenerated.',
    })
  }
})

module.exports = router
