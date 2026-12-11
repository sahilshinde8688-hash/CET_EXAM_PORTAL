const express = require('express')
const db = require('../services/dbService')
const { createTeacherExamReport } = require('../services/teacherExamReport')
const { protect, adminOnly } = require('../middleware/auth')
const { apiLimiter } = require('../middleware/rateLimit')
const { validateCsrfToken } = require('../middleware/csrf')

const router = express.Router()
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const STANDALONE_REPORT_ID_RE = /^test:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i
const isClosed = (assignment, now = Date.now()) => assignment.schedulingStatus === 'expired'
  || Date.parse(assignment.endDateTime) <= now

router.use(protect, adminOnly)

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
    const allAssignments = await db.getMockTestAssignments()
    const assignments = allAssignments
      .filter(assignment => assignment.status === 'active'
        && assignment.visibility !== 'draft'
        && (isClosed(assignment, now.getTime()) || Date.parse(assignment.startDateTime) <= now.getTime()))
      .slice(0, 50)
    const assignedTestIds = new Set(allAssignments
      .filter(assignment => assignment.status === 'active')
      .map(assignment => String(assignment.mockTestId)))
    const standaloneTests = (await db.getMockTests())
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
