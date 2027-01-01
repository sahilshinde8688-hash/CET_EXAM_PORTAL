const express = require('express')
const { randomUUID } = require('crypto')
const db = require('../services/dbService')
const { protect, adminOnly } = require('../middleware/auth')
const { apiLimiter } = require('../middleware/rateLimit')
const { validateCsrfToken } = require('../middleware/csrf')
const { evaluateAndSaveMockTestAttempt, evaluateMockTestAttempt } = require('../services/mockTestEvaluation')
const { getMockTestScheduleState } = require('../utils/mockTestSchedule')
const emailNotifications = require('../services/emailNotificationService')
const notifications = require('../services/notificationService')
const { getAuthorizedAdminBranch } = require('../utils/adminRoles')

const adminRouter = express.Router()
const studentRouter = express.Router()
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const branches = new Set(['Byculla', 'Worli', 'Prabhadevi'])
const examTypes = new Set(['PCM', 'PCB', 'PCMB'])
const visibilities = new Set(['scheduled', 'available', 'draft'])
const resultVisibilities = new Set(['immediate', 'after_close', 'admin_only', 'hidden'])
const integrityEventReasons = new Set([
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
])

const normalizeQuestionTimeSpent = (value, attempt, durationSeconds) => {
  const timings = value === undefined ? attempt.questionTimeSpent || {} : value
  if (!timings || typeof timings !== 'object' || Array.isArray(timings)
    || Object.entries(timings).some(([questionId, seconds]) =>
      !attempt.questionIds.includes(questionId)
      || !Number.isInteger(Number(seconds))
      || Number(seconds) < 0
      || Number(seconds) > Math.min(durationSeconds, 36000))) {
    throw Object.assign(new Error('Question timings contain an invalid question or time value.'), { status: 400 })
  }
  if (Object.values(timings).reduce((sum, seconds) => sum + Number(seconds), 0) > Math.min(durationSeconds, 36000)) {
    throw Object.assign(new Error('Total question time cannot exceed the assigned test duration.'), { status: 400 })
  }
  return timings
}

const currentAssignmentScheduleStatus = assignment => {
  if (assignment.status !== 'active' || assignment.schedulingStatus === 'cancelled') return 'cancelled'
  if (assignment.visibility === 'draft') return 'draft'
  if (assignment.schedulingStatus === 'expired') return 'expired'
  return getMockTestScheduleState(assignment.startDateTime, assignment.endDateTime)
}

const canAccessAssignmentBranch = async (req, assignment, studentBranches) => {
  const authorizedBranch = getAuthorizedAdminBranch(req.user)
  if (!authorizedBranch) return true
  if (assignment.branch && assignment.branch !== authorizedBranch) return false
  if (!Array.isArray(assignment.studentIds) || assignment.studentIds.length === 0) return false
  const branches = studentBranches || await db.getUserBranchesByIds(assignment.studentIds)
  return assignment.studentIds.every(studentId => branches[String(studentId)] === authorizedBranch)
}

const safeError = (res, status, message, error) =>
  res.status(status).json({ success: false, message, error: error || message })

const normalizeRequest = (body, test) => {
  const startsAt = new Date(body.startDateTime)
  const endsAt = new Date(body.endDateTime)
  const timeZone = typeof body.timeZone === 'string' && body.timeZone.trim()
    ? body.timeZone.trim()
    : 'Asia/Kolkata'
  const attemptLimit = body.attemptLimit === null || body.attemptLimit === 'unlimited'
    ? null
    : Number(body.attemptLimit)
  const maxViolations = Number(body.maxViolations ?? 3)
  const duration = Number(test.duration)

  if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime())) {
    throw Object.assign(new Error('Enter valid start and end dates.'), { status: 400 })
  }
  if (startsAt >= endsAt) throw Object.assign(new Error('Expiry date and time must be later than the start date and time.'), { status: 400 })
  if (endsAt.getTime() <= Date.now()) throw Object.assign(new Error('The expiry date and time must be in the future.'), { status: 400 })
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
  } catch {
    throw Object.assign(new Error('Select a valid time zone.'), { status: 400 })
  }
  if (!Number.isInteger(duration) || duration <= 0) throw Object.assign(new Error('The mock test duration is invalid.'), { status: 400 })
  if (attemptLimit !== null && (!Number.isInteger(attemptLimit) || attemptLimit < 1)) {
    throw Object.assign(new Error('Attempt limit must be a positive number or unlimited.'), { status: 400 })
  }
  if (!Number.isInteger(maxViolations) || maxViolations < 1 || maxViolations > 20) {
    throw Object.assign(new Error('Maximum permitted exam violations must be between 1 and 20.'), { status: 400 })
  }
  if (!visibilities.has(body.visibility)) throw Object.assign(new Error('Select a valid test visibility.'), { status: 400 })
  if (!resultVisibilities.has(body.resultVisibility)) throw Object.assign(new Error('Select a valid result visibility.'), { status: 400 })

  return {
    startDateTime: startsAt.toISOString(),
    endDateTime: endsAt.toISOString(),
    timeZone,
    duration,
    attemptLimit,
    maxViolations,
    visibility: body.visibility,
    resultVisibility: body.resultVisibility,
    randomizeQuestions: Boolean(body.randomizeQuestions),
    randomizeOptions: Boolean(body.randomizeOptions),
    allowBackNavigation: Boolean(body.allowBackNavigation),
    allowResume: Boolean(body.allowResume),
  }
}

const resolveStudents = async (body, req) => {
  let allStudents = await db.getApprovedStudentsForAssignment()
  const authorizedBranch = getAuthorizedAdminBranch(req.user)
  if (authorizedBranch) allStudents = allStudents.filter(student => student.branch === authorizedBranch)
  let students
  if (body.assignedTo === 'all') {
    students = allStudents
  } else if (body.assignedTo === 'students') {
    if (!Array.isArray(body.studentIds) || body.studentIds.length === 0) {
      throw Object.assign(new Error('Select at least one student.'), { status: 400 })
    }
    if (body.studentIds.some(id => typeof id !== 'string' || !UUID_RE.test(id))) {
      throw Object.assign(new Error('One or more selected student IDs are invalid.'), { status: 400 })
    }
    const ids = new Set(body.studentIds.map(id => id.toLowerCase()))
    students = allStudents.filter(student => ids.has(String(student.id || student._id)))
    if (students.length !== ids.size) throw Object.assign(new Error('One or more selected students are unavailable.'), { status: 400 })
  } else if (body.assignedTo === 'batch') {
    const batchId = Number(body.batchId)
    if (!Number.isInteger(batchId)) throw Object.assign(new Error('Select a valid batch.'), { status: 400 })
    students = allStudents.filter(student => Number(student.batch) === batchId)
  } else if (body.assignedTo === 'branch') {
    if (!branches.has(body.branch)) throw Object.assign(new Error('Select a valid branch.'), { status: 400 })
    students = allStudents.filter(student => student.branch === body.branch)
  } else if (body.assignedTo === 'examType') {
    if (!examTypes.has(body.examType)) throw Object.assign(new Error('Select a valid exam category.'), { status: 400 })
    students = allStudents.filter(student => student.examType === body.examType)
  } else {
    throw Object.assign(new Error('Select a valid student group.'), { status: 400 })
  }

  if (!students.length) throw Object.assign(new Error('No approved students match the selected group.'), { status: 400 })
  return students.map(student => String(student.id || student._id))
}

const validateTestQuestions = async (test) => {
  if (!Array.isArray(test.questionIds) || test.questionIds.length === 0) {
    throw Object.assign(new Error('This mock test does not contain saved questions.'), { status: 400 })
  }
  if (test.questionIds.some(id => typeof id !== 'string' || !UUID_RE.test(id))) {
    throw Object.assign(new Error('This mock test contains an invalid question ID.'), { status: 400 })
  }
  if (!Number.isInteger(Number(test.questions)) || Number(test.questions) <= 0) {
    throw Object.assign(new Error('The mock test question count is invalid.'), { status: 400 })
  }
  const questions = await db.getQuestions({ ids: test.questionIds, isActive: true }, { isAdmin: true })
  const questionsById = new Map(questions.map(question => [String(question._id), question]))
  if (questionsById.size !== test.questionIds.length) {
    throw Object.assign(new Error('One or more mock-test questions are missing or inactive.'), { status: 400 })
  }
  let totalMarks = 0
  for (const id of test.questionIds) {
    const question = questionsById.get(String(id))
    const marks = Number(question.marks)
    if (!Array.isArray(question.options) || question.options.length < 2
      || !Number.isInteger(Number(question.correctIndex))
      || Number(question.correctIndex) < 0
      || Number(question.correctIndex) >= question.options.length
      || !Number.isFinite(marks) || marks <= 0) {
      throw Object.assign(new Error(`Question ${id} has invalid answer options or marks.`), { status: 400 })
    }
    totalMarks += marks
  }
  if (!Number.isFinite(totalMarks) || totalMarks <= 0) {
    throw Object.assign(new Error('The mock test must have valid marks.'), { status: 400 })
  }
  return { questions, totalMarks }
}

const prepareAssignment = async (body, existing, req) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw Object.assign(new Error('Assignment details are required.'), { status: 400 })
  }
  const mockTestId = existing?.mockTestId || body.mockTestId
  if (typeof mockTestId !== 'string' || !UUID_RE.test(mockTestId)) {
    throw Object.assign(new Error('Select a valid mock test.'), { status: 400 })
  }
  const test = await db.getMockTestById(mockTestId)
  if (!test) throw Object.assign(new Error('Mock test not found.'), { status: 404 })
  const authorizedBranch = getAuthorizedAdminBranch(req.user)
  if (authorizedBranch && test.branchId && req.user.branchId && test.branchId !== req.user.branchId) {
    throw Object.assign(new Error('You cannot assign an exam from another branch.'), { status: 403 })
  }
  if (authorizedBranch && body.assignedTo === 'branch' && body.branch !== authorizedBranch) {
    throw Object.assign(new Error('Branch administrators can assign exams only to their own branch.'), { status: 403 })
  }
  await validateTestQuestions(test)
  const settings = normalizeRequest(body, test)
  const assignedTo = body.assignedTo
  const studentIds = await resolveStudents(body, req)
  return {
    ...settings,
    mockTestId,
    mockTestName: test.title,
    assignedTo,
    studentIds,
    batchId: assignedTo === 'batch' ? Number(body.batchId) : null,
    branch: assignedTo === 'branch' ? body.branch : null,
    examType: assignedTo === 'examType' ? body.examType : (test.examType || null),
    subject: test.subject,
    questionCount: test.questionIds.length,
  }
}

adminRouter.use(protect, adminOnly)

adminRouter.get('/fullscreen-exit-events', apiLimiter, async (req, res) => {
  const rawAfter = req.query.after
  const parsedAfter = typeof rawAfter === 'string' ? Date.parse(rawAfter) : Number.NaN
  if (rawAfter !== undefined && !Number.isFinite(parsedAfter)) {
    return safeError(res, 400, 'Invalid fullscreen alert cursor.')
  }

  const after = new Date(Number.isFinite(parsedAfter) ? parsedAfter : Date.now() - 15_000).toISOString()
  const branch = getAuthorizedAdminBranch(req.user)
  try {
    const events = await db.getMockTestFullscreenExitEvents(after, branch)
    return res.json({
      success: true,
      events,
      nextCursor: events.length
        ? events[events.length - 1].receivedAt || events[events.length - 1].occurredAt
        : after,
    })
  } catch (error) {
    return safeError(res, 500, 'Failed to load fullscreen exit alerts.')
  }
})

adminRouter.post('/assign', validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const payload = await prepareAssignment(req.body, null, req)
    const existingAssignments = await db.getMockTestAssignments()
    const overlaps = existingAssignments.some(assignment =>
      assignment.status === 'active'
      && assignment.mockTestId === payload.mockTestId
      && assignment.studentIds.some(id => payload.studentIds.includes(id)))
    if (overlaps && req.body.allowDuplicateAssignment !== true) {
      return safeError(res, 409, 'This mock test is already assigned to one or more selected students.', 'Set allowDuplicateAssignment to true only when a deliberate repeat assignment is required.')
    }
    const assignment = await db.createMockTestAssignment({
      ...payload,
      allowDuplicateAssignment: req.body.allowDuplicateAssignment === true,
      createdBy: req.user.id || req.user._id,
    })
    console.info(`[mock-test-schedule] Created assignment ${assignment._id} (${assignment.schedulingStatus})`)
    return res.status(201).json({ success: true, message: 'Mock test assigned successfully.', assignmentId: assignment._id, assignment })
  } catch (error) {
    if (error.code === '23505') return safeError(res, 409, 'This mock test is already assigned to one or more selected students.')
    return safeError(res, error.status || 500, error.status ? error.message : 'Mock test assignment failed.', error.status ? error.message : 'The assignment could not be saved. Please retry.')
  }
})

adminRouter.get('/assignments', apiLimiter, async (req, res) => {
  try {
    let assignments = await db.getMockTestAssignments()
    const authorizedBranch = getAuthorizedAdminBranch(req.user)
    const studentBranches = authorizedBranch
      ? await db.getUserBranchesByIds(assignments
        .filter(assignment => !assignment.branch || assignment.branch === authorizedBranch)
        .flatMap(assignment => assignment.studentIds || []))
      : null
    const accessibleAssignments = []
    for (const assignment of assignments) {
      if (await canAccessAssignmentBranch(req, assignment, studentBranches)) accessibleAssignments.push(assignment)
    }
    assignments = accessibleAssignments
    const enriched = await Promise.all(assignments.map(async assignment => {
      const attempts = await db.getMockTestAttempts(assignment._id)
      return {
        ...assignment,
        schedulingStatus: currentAssignmentScheduleStatus(assignment),
        assignedStudentCount: assignment.studentIds.length,
        attemptCount: attempts.length,
      }
    }))
    return res.json({ success: true, assignments: enriched })
  } catch (error) {
    return safeError(res, 500, 'Failed to load mock-test assignments.', 'The assignment list could not be loaded.')
  }
})

adminRouter.get('/assignments/:id', apiLimiter, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return safeError(res, 400, 'Invalid assignment ID.')
    const assignment = await db.getMockTestAssignmentById(req.params.id)
    if (!assignment) return safeError(res, 404, 'Assignment not found.')
    if (!await canAccessAssignmentBranch(req, assignment)) {
      return safeError(res, 403, 'Access denied: assignment belongs to another branch.')
    }
    return res.json({
      success: true,
      assignment: { ...assignment, schedulingStatus: currentAssignmentScheduleStatus(assignment) },
      assignedStudentCount: assignment.studentIds.length,
    })
  } catch (error) {
    return safeError(res, 500, 'Failed to load assignment.')
  }
})

adminRouter.put('/assignments/:id', validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return safeError(res, 400, 'Invalid assignment ID.')
    const existing = await db.getMockTestAssignmentById(req.params.id)
    if (!existing) return safeError(res, 404, 'Assignment not found.')
    if (!await canAccessAssignmentBranch(req, existing)) {
      return safeError(res, 403, 'Access denied: assignment belongs to another branch.')
    }
    if (existing.status !== 'active') return safeError(res, 409, 'Cancelled or archived assignments cannot be edited.')
    const test = await db.getMockTestById(existing.mockTestId)
    if (!test) return safeError(res, 404, 'Source mock test not found.')
    const recipientIds = Array.isArray(req.body.studentIds) ? req.body.studentIds.map(id => String(id).toLowerCase()).sort() : null
    const existingRecipientIds = [...existing.studentIds].map(id => String(id).toLowerCase()).sort()
    if (req.body.assignedTo && req.body.assignedTo !== existing.assignedTo
      || recipientIds && (recipientIds.length !== existingRecipientIds.length || recipientIds.some((id, index) => id !== existingRecipientIds[index]))
      || existing.assignedTo === 'batch' && req.body.batchId !== undefined && Number(req.body.batchId) !== existing.batchId
      || existing.assignedTo === 'branch' && req.body.branch !== undefined && req.body.branch !== existing.branch
      || existing.assignedTo === 'examType' && req.body.examType !== undefined && req.body.examType !== existing.examType) {
      return safeError(res, 409, 'Use Reassign to change the assigned students. Create a new assignment instead.')
    }
    const scheduleChanged = req.body.startDateTime !== undefined
      || req.body.endDateTime !== undefined
      || req.body.timeZone !== undefined
    const currentScheduleStatus = currentAssignmentScheduleStatus(existing)
    if (scheduleChanged && ['active', 'expired'].includes(currentScheduleStatus)
      && req.body.confirmReschedule !== true) {
      return safeError(res, 409, 'Rescheduling an active or expired test requires explicit confirmation.', 'Retry with confirmReschedule set to true.')
    }
    if (scheduleChanged && ['active', 'expired'].includes(currentScheduleStatus)) {
      const attempts = await db.getMockTestAttempts(existing._id)
      if (attempts.some(attempt => attempt.status === 'in_progress')) {
        return safeError(res, 409, 'A test with an in-progress student attempt cannot be rescheduled.')
      }
    }
    const payload = normalizeRequest({
      ...existing,
      ...req.body,
      startDateTime: req.body.startDateTime ?? existing.startDateTime,
      endDateTime: req.body.endDateTime ?? existing.endDateTime,
      timeZone: req.body.timeZone ?? existing.timeZone,
    }, test)
    payload.schedulingStatus = payload.visibility === 'draft'
      ? 'draft'
      : getMockTestScheduleState(payload.startDateTime, payload.endDateTime)
    payload.activatedAt = payload.schedulingStatus === 'active' ? new Date().toISOString() : null
    payload.expiredAt = payload.schedulingStatus === 'expired' ? payload.endDateTime : null
    const updated = await db.updateMockTestAssignment(req.params.id, payload, {
      schedulingStatus: existing.schedulingStatus,
      startDateTime: existing.startDateTime,
      endDateTime: existing.endDateTime,
    })
    if (!updated) return safeError(res, 409, 'This schedule changed while you were editing it. Refresh and retry.')
    console.info(`[mock-test-schedule] Updated assignment ${updated._id} (${updated.schedulingStatus})`)
    return res.json({ success: true, message: 'Assignment updated successfully.', assignment: updated })
  } catch (error) {
    return safeError(res, error.status || 500, error.status ? error.message : 'Assignment update failed.')
  }
})

adminRouter.delete('/assignments/:id', validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return safeError(res, 400, 'Invalid assignment ID.')
    const assignment = await db.getMockTestAssignmentById(req.params.id)
    if (!assignment) return safeError(res, 404, 'Assignment not found.')
    if (!await canAccessAssignmentBranch(req, assignment)) {
      return safeError(res, 403, 'Access denied: assignment belongs to another branch.')
    }
    const attempts = await db.getMockTestAttempts(assignment._id)
    if (attempts.length === 0) {
      const deleted = await db.deleteMockTestAssignment(assignment._id)
      if (!deleted) return safeError(res, 404, 'Assignment not found.')
      console.info(`[mock-test-schedule] Deleted assignment ${assignment._id}`)
      return res.json({ success: true, message: 'Schedule deleted.' })
    }
    const updated = await db.updateMockTestAssignment(assignment._id, {
      status: 'archived',
      schedulingStatus: 'cancelled',
    })
    console.info(`[mock-test-schedule] Archived assignment ${updated._id}; preserving ${attempts.length} attempt(s)`)
    return res.json({ success: true, message: 'Assignment archived; existing attempts and results were preserved.', assignment: updated })
  } catch (error) {
    return safeError(res, 500, 'Failed to cancel assignment.')
  }
})

adminRouter.get('/assignments/:id/attempts', apiLimiter, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return safeError(res, 400, 'Invalid assignment ID.')
    const assignment = await db.getMockTestAssignmentById(req.params.id)
    if (!assignment) return safeError(res, 404, 'Assignment not found.')
    if (!await canAccessAssignmentBranch(req, assignment)) {
      return safeError(res, 403, 'Access denied: assignment belongs to another branch.')
    }
    const attempts = await db.getMockTestAttempts(assignment._id)
    return res.json({ success: true, attempts })
  } catch (error) {
    return safeError(res, 500, 'Failed to load student attempts.')
  }
})

adminRouter.post('/assignments/:id/complete', validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return safeError(res, 400, 'Invalid assignment ID.')
    let assignment = await db.getMockTestAssignmentById(req.params.id)
    if (!assignment) return safeError(res, 404, 'Assignment not found.')
    if (!await canAccessAssignmentBranch(req, assignment)) {
      return safeError(res, 403, 'Access denied: assignment belongs to another branch.')
    }
    if (assignment.status !== 'active' || assignment.visibility === 'draft') {
      return safeError(res, 409, 'This assignment cannot be completed.')
    }
    if (Date.parse(assignment.startDateTime) > Date.now()) {
      return safeError(res, 409, 'A scheduled test cannot be completed before it starts.')
    }
    if (assignment.schedulingStatus !== 'expired') {
      const now = new Date().toISOString()
      const updated = await db.updateMockTestAssignment(req.params.id, {
        endDateTime: now,
        schedulingStatus: 'expired',
        expiredAt: now,
      }, {
        schedulingStatus: assignment.schedulingStatus,
        startDateTime: assignment.startDateTime,
        endDateTime: assignment.endDateTime,
      })
      if (!updated) {
        assignment = await db.getMockTestAssignmentById(req.params.id)
        if (!assignment || assignment.schedulingStatus !== 'expired') {
          return safeError(res, 409, 'The assignment changed while it was being completed. Refresh and retry.')
        }
      } else {
        assignment = updated
      }
    }

    const attempts = await db.getMockTestAttempts(assignment._id, undefined, { limit: 1000 })
    let finalizationFailures = 0
    for (const attempt of attempts) {
      if (!['in_progress', 'submitted', 'expired'].includes(attempt.status)) continue
      try {
        let currentAttempt = attempt
        if (attempt.status === 'in_progress') {
          const submittedAt = assignment.expiredAt || assignment.endDateTime || new Date().toISOString()
          const elapsed = Math.floor((Date.parse(submittedAt) - Date.parse(attempt.startedAt)) / 1000)
          currentAttempt = await db.expireMockTestAttempt(
            attempt._id,
            submittedAt,
            Math.max(0, Math.min(Number(assignment.duration) * 60, elapsed)),
          ) || await db.getMockTestAttemptById(attempt._id)
        }
        if (currentAttempt && !currentAttempt.resultId) {
          await evaluateAndSaveMockTestAttempt(currentAttempt, assignment)
        }
      } catch (error) {
        finalizationFailures += 1
        console.error(`[mock-test] Could not finalize attempt ${attempt._id} after admin completion:`, error.message)
      }
    }
    let emailSummary = { queued: 0, skipped: 0, failed: 0 }
    try {
      emailSummary = await emailNotifications.sendAssignmentCompletionNotifications(assignment._id)
    } catch (error) {
      emailSummary.failed = Math.max(1, emailSummary.failed)
      console.error(`[email] Could not queue completion reports for assignment ${assignment._id}:`, error.message)
    }
    if (finalizationFailures) emailSummary.failed += finalizationFailures
    return res.json({
      success: true,
      message: finalizationFailures
        ? 'The test is closed. Some saved attempts still need result finalization; retry completion to finish processing.'
        : 'The test is closed and student report emails have been queued.',
      assignment,
      emailSummary,
    })
  } catch (error) {
    console.error('[mock-test] Could not complete assignment:', error)
    return safeError(res, 500, 'The test could not be completed.')
  }
})

const studentIdFor = req => String(req.user.id || req.user._id)
const studentCanAccess = (assignment, studentId) =>
  assignment && assignment.status === 'active' && assignment.studentIds.includes(studentId)
const publicAssignmentForStudent = assignment => {
  const { studentIds, createdBy, ...publicAssignment } = assignment
  return publicAssignment
}
const getMockTestChapterNames = (test, questions) => {
  const chapters = new Map()
  const addChapter = value => {
    if (typeof value !== 'string' || !value.trim()) return
    const name = value.trim()
    const key = name.toLocaleLowerCase()
    if (!chapters.has(key)) chapters.set(key, name)
  }
  const addChapters = value => {
    if (Array.isArray(value)) value.forEach(addChapter)
    else addChapter(value)
  }

  const config = test?.config
  if (config && typeof config === 'object' && !Array.isArray(config)) {
    addChapter(config.chapter)
    addChapters(config.chapters)
    if (Array.isArray(config.sections)) {
      for (const section of config.sections) {
        if (!section || typeof section !== 'object' || Array.isArray(section)) continue
        addChapter(section.chapter)
        addChapters(section.chapters)
      }
    }
  }

  questions.forEach(question => addChapter(question.chapter))
  if (chapters.size === 0) questions.forEach(question => addChapter(question.topic))
  return Array.from(chapters.values())
}
const attemptForResultVisibility = (attempt, canViewResult) => {
  if (canViewResult) return attempt
  const { score, resultId, ...safeAttempt } = attempt
  return safeAttempt
}
const notifyVisibleResult = async (result, canViewResult) => {
  await notifications.notifyAdminActivity({
    branch: result.branch,
    title: 'Student submitted a test',
    message: `${result.studentName || 'A student'} submitted ${result.testName || 'a mock test'}.`,
    targetPage: 'reports',
    targetType: 'result',
    targetId: result._id || result.id,
    dedupeKey: `result:${result._id || result.id}:submitted`,
  }).catch(error => console.error('[notifications] Could not notify admins of submission:', error.message))
  if (!canViewResult) return
  try {
    await emailNotifications.sendSavedResultNotifications(result._id || result.id)
  } catch (emailError) {
    console.error('[email] Could not queue assigned-test result notification:', emailError.message)
  }
}

const shuffle = values => {
  const output = [...values]
  for (let index = output.length - 1; index > 0; index -= 1) {
    const next = Math.floor(Math.random() * (index + 1))
    ;[output[index], output[next]] = [output[next], output[index]]
  }
  return output
}

const formatQuestionsForAttempt = (attempt, fullQuestions) => {
  const questionsById = new Map(fullQuestions.map(question => [String(question._id), question]))
  return attempt.questionIds.map(id => {
    const question = questionsById.get(String(id))
    if (!question) throw Object.assign(new Error('A question in this test is no longer available.'), { status: 409 })
    const { correctIndex, solution, ...safeQuestion } = question
    const optionOrder = attempt.optionOrders[String(id)] || question.options.map((_, index) => index)
    return { ...safeQuestion, options: optionOrder.map(index => question.options[index]) }
  })
}

const questionsForAttempt = async (attempt) => {
  const fullQuestions = await db.getQuestions({ ids: attempt.questionIds, isActive: true }, { isAdmin: true })
  return formatQuestionsForAttempt(attempt, fullQuestions)
}

studentRouter.use(protect, (req, res, next) => {
  if (req.user.role !== 'student') return safeError(res, 403, 'Student access is required.')
  return next()
})

studentRouter.post('/attempts/:attemptId/fullscreen-exit', validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.attemptId)) return safeError(res, 400, 'Invalid attempt ID.')
    const reason = req.body?.reason
    if (!['app_background', 'system_ui_visible'].includes(reason)) {
      return safeError(res, 400, 'Invalid fullscreen exit reason.')
    }

    const studentId = studentIdFor(req)
    const attempt = await db.getMockTestAttemptById(req.params.attemptId)
    if (!attempt || attempt.studentId !== studentId) return safeError(res, 404, 'Attempt not found.')
    if (attempt.status !== 'in_progress') return safeError(res, 409, 'This exam attempt is no longer active.')

    const assignment = await db.getMockTestAssignmentById(attempt.assignmentId)
    if (!studentCanAccess(assignment, studentId)) return safeError(res, 403, 'This exam is no longer assigned to you.')

    const branches = await db.getUserBranchesByIds([studentId])
    const result = await db.recordMockTestIntegrityEvent({
      eventId: randomUUID(),
      attemptId: attempt._id,
      assignmentId: assignment._id,
      studentId,
      occurredAt: new Date().toISOString(),
      studentName: String(req.user.name || 'Student').trim().slice(0, 100),
      examName: String(assignment.mockTestName || 'Assigned exam').trim().slice(0, 200),
      branch: branches[studentId] || null,
      reason,
    })
    return res.status(201).json({ success: true, ...result })
  } catch (error) {
    return safeError(res, error.status || 500, error.status ? error.message : 'Failed to report the fullscreen exit.')
  }
})

studentRouter.post('/attempts/:attemptId/integrity-event', validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.attemptId)) return safeError(res, 400, 'Invalid attempt ID.')
    const { eventId, reason, occurredAt } = req.body || {}
    if (
      !UUID_RE.test(eventId || '')
      || !integrityEventReasons.has(reason)
      || typeof occurredAt !== 'string'
      || !Number.isFinite(Date.parse(occurredAt))
    ) {
      return safeError(res, 400, 'Invalid exam integrity event.')
    }

    const studentId = studentIdFor(req)
    const attempt = await db.getMockTestAttemptById(req.params.attemptId)
    if (!attempt || attempt.studentId !== studentId) return safeError(res, 404, 'Attempt not found.')

    const assignment = await db.getMockTestAssignmentById(attempt.assignmentId)
    if (!studentCanAccess(assignment, studentId)) return safeError(res, 403, 'This exam is no longer assigned to you.')

    let answers
    if (attempt.status === 'in_progress' && req.body.answers !== undefined) {
      if (!req.body.answers || typeof req.body.answers !== 'object' || Array.isArray(req.body.answers)) {
        return safeError(res, 400, 'Attempt answers must be an object.')
      }
      answers = {}
      for (const [questionId, value] of Object.entries(req.body.answers)) {
        const optionCount = attempt.optionOrders[questionId]?.length || 0
        if (!attempt.questionIds.includes(questionId) || !Number.isInteger(Number(value))
          || Number(value) < 0 || Number(value) >= optionCount) {
          return safeError(res, 400, 'Attempt answers contain an invalid question or option.')
        }
        answers[questionId] = Number(value)
      }
    }

    const branches = await db.getUserBranchesByIds([studentId])
    const result = await db.recordMockTestIntegrityEvent({
      eventId,
      attemptId: attempt._id,
      studentId,
      occurredAt,
      answers,
      studentName: String(req.user.name || 'Student').trim().slice(0, 100),
      examName: String(assignment.mockTestName || 'Assigned exam').trim().slice(0, 200),
      branch: branches[studentId] || null,
      reason,
    })
    return res.status(201).json({
      success: true,
      ...result,
    })
  } catch (error) {
    return safeError(res, error.status || 500, error.status ? error.message : 'Failed to record the exam integrity event.')
  }
})

studentRouter.get('/assigned', apiLimiter, async (req, res) => {
  try {
    const studentId = studentIdFor(req)
    const assignments = (await db.getMockTestAssignments()).filter(assignment =>
      assignment.studentIds.includes(studentId) && assignment.status === 'active' && assignment.visibility !== 'draft')
    const assigned = await Promise.all(assignments.map(async assignment => {
      const attempts = await db.getMockTestAttempts(assignment._id, studentId)
      const test = await db.getMockTestById(assignment.mockTestId)
      const assignedQuestions = test?.questionIds?.length
        ? await db.getQuestions({ ids: test.questionIds, isActive: true }, { isAdmin: true })
        : []
      const activeAttempt = attempts.find(attempt => attempt.status === 'in_progress') || null
      const completedAttempts = attempts.filter(attempt => attempt.status === 'submitted').length
      const now = Date.now()
      const canSeeResults = assignment.resultVisibility === 'immediate'
        || assignment.resultVisibility === 'after_close' && now >= new Date(assignment.endDateTime).getTime()
      const results = canSeeResults
        ? (await Promise.all(attempts.filter(attempt => ['submitted', 'expired'].includes(attempt.status) && attempt.resultId)
          .map(attempt => db.getTestResultById(attempt.resultId))))
          .filter(Boolean)
          .map(result => ({ score: result.score, totalMarks: result.totalMarks, attemptedAt: result.attemptedAt }))
        : []
      let status = 'Available'
      if (now < new Date(assignment.startDateTime).getTime()) status = 'Upcoming'
      else if (now >= new Date(assignment.endDateTime).getTime() || assignment.schedulingStatus === 'expired') status = 'Expired'
      else if (activeAttempt) status = 'In Progress'
      else if (completedAttempts && assignment.attemptLimit !== null && completedAttempts >= assignment.attemptLimit) status = 'Submitted'
      else if (assignment.visibility === 'draft') status = 'Upcoming'
      return {
        ...publicAssignmentForStudent(assignment),
        subject: test?.subject || '',
        examType: test?.examType || assignment.examType,
        chapters: getMockTestChapterNames(test, assignedQuestions),
        questionCount: assignedQuestions.length,
        totalMarks: assignedQuestions.reduce((total, question) => total + (Number(question.marks) || 0), 0),
        status,
        attemptsUsed: attempts.length,
        hasSubmittedAttempt: completedAttempts > 0,
        attemptsRemaining: assignment.attemptLimit === null ? null : Math.max(0, assignment.attemptLimit - attempts.length),
        activeAttemptId: activeAttempt?._id || null,
        results,
      }
    }))
    return res.json({ success: true, assignments: assigned })
  } catch (error) {
    return safeError(res, 500, 'Failed to load assigned mock tests.')
  }
})

studentRouter.get('/assigned/:id', apiLimiter, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.id)) return safeError(res, 400, 'Invalid assignment ID.')
    const assignment = await db.getMockTestAssignmentById(req.params.id)
    if (!studentCanAccess(assignment, studentIdFor(req)) || assignment.visibility === 'draft') return safeError(res, 404, 'Assigned mock test not found.')
    const attempts = await db.getMockTestAttempts(assignment._id, studentIdFor(req))
    const canSeeResults = assignment.resultVisibility === 'immediate'
      || assignment.resultVisibility === 'after_close' && Date.now() >= new Date(assignment.endDateTime).getTime()
    return res.json({
      success: true,
      assignment: publicAssignmentForStudent(assignment),
      attempts: attempts.map(({ answers, questionIds, optionOrders, score, resultId, ...attempt }) => ({
        ...attempt,
        ...(canSeeResults ? { score, resultId } : {}),
      })),
    })
  } catch (error) {
    return safeError(res, 500, 'Failed to load assigned mock test.')
  }
})

studentRouter.post('/:assignmentId/start', validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.assignmentId)) return safeError(res, 400, 'Invalid assignment ID.')
    const studentId = studentIdFor(req)
    const assignment = await db.getMockTestAssignmentById(req.params.assignmentId)
    if (!studentCanAccess(assignment, studentId)) return safeError(res, 404, 'Assigned mock test not found.')
    if (assignment.visibility === 'draft') return safeError(res, 403, 'This test is not available to students.')
    const now = Date.now()
    if (now < new Date(assignment.startDateTime).getTime()) return safeError(res, 403, 'This test has not started yet.')
    if (now >= new Date(assignment.endDateTime).getTime() || assignment.schedulingStatus === 'expired') return safeError(res, 410, 'This test has expired.')

    const attempts = await db.getMockTestAttempts(assignment._id, studentId)
    const activeAttempt = attempts.find(attempt => attempt.status === 'in_progress')
    if (activeAttempt) {
      if (!assignment.allowResume) return safeError(res, 409, 'An attempt is already in progress and resume is disabled.')
      const questions = await questionsForAttempt(activeAttempt)
      return res.json({ success: true, message: 'Resuming your attempt.', assignment: publicAssignmentForStudent(assignment), attempt: activeAttempt, questions, resumed: true })
    }
    if (assignment.attemptLimit !== null && attempts.length >= assignment.attemptLimit) {
      return safeError(res, 409, 'You have used all attempts for this mock test.')
    }

    const test = await db.getMockTestById(assignment.mockTestId)
    if (!test) return safeError(res, 404, 'The source mock test is no longer available.')
    const { questions: validatedQuestions, totalMarks } = await validateTestQuestions(test)
    const questionIds = assignment.randomizeQuestions ? shuffle(test.questionIds) : [...test.questionIds]
    const optionOrders = {}
    for (const questionId of questionIds) {
      const question = validatedQuestions.find(item => String(item._id) === String(questionId))
      optionOrders[String(questionId)] = assignment.randomizeOptions
        ? shuffle(question.options.map((_, index) => index))
        : question.options.map((_, index) => index)
    }
    const responseQuestions = formatQuestionsForAttempt({ questionIds, optionOrders }, validatedQuestions)
    let attempt
    try {
      attempt = await db.createMockTestAttempt({
        assignmentId: assignment._id,
        mockTestId: assignment.mockTestId,
        studentId,
        attemptNumber: attempts.length + 1,
        totalMarks,
        questionIds,
        optionOrders,
      })
    } catch (error) {
      if (error.code === '23505') return safeError(res, 409, 'An attempt was just started for this assignment. Refresh to resume it.')
      throw error
    }
    return res.status(201).json({ success: true, message: 'Mock test started.', assignment: publicAssignmentForStudent(assignment), attempt, questions: responseQuestions, resumed: false })
  } catch (error) {
    return safeError(res, error.status || 500, error.status ? error.message : 'Could not start mock test.', error.status ? error.message : 'Please retry starting this test.')
  }
})

studentRouter.put('/attempts/:attemptId/progress', validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.attemptId)) return safeError(res, 400, 'Invalid attempt ID.')
    const attempt = await db.getMockTestAttemptById(req.params.attemptId)
    if (!attempt || attempt.studentId !== studentIdFor(req)) return safeError(res, 404, 'Attempt not found.')
    if (attempt.status !== 'in_progress') return safeError(res, 409, attempt.status === 'expired' ? 'This attempt has expired.' : 'This attempt has already been submitted.')
    const assignment = await db.getMockTestAssignmentById(attempt.assignmentId)
    if (!studentCanAccess(assignment, studentIdFor(req))) return safeError(res, 403, 'This assignment is no longer active.')
    if (assignment.schedulingStatus === 'expired') return safeError(res, 410, 'This test has been completed by an administrator.')
    const questionTimeSpent = normalizeQuestionTimeSpent(req.body.questionTimeSpent, attempt, assignment.duration * 60)
    const now = Date.now()
    const deadline = Math.min(
      new Date(assignment.endDateTime).getTime(),
      new Date(attempt.startedAt).getTime() + assignment.duration * 60_000,
    )
    if (now >= deadline) {
      const timeSpent = Math.max(0, Math.floor((deadline - new Date(attempt.startedAt).getTime()) / 1000))
      const expired = await db.expireMockTestAttempt(attempt._id, new Date(deadline).toISOString(), timeSpent, questionTimeSpent)
      if (expired) {
        try {
          await evaluateAndSaveMockTestAttempt(expired, assignment)
        } catch (error) {
          console.error(`Failed to evaluate expired mock-test attempt ${attempt._id}:`, error)
          return safeError(res, 503, 'The attempt expired and was saved. Result evaluation is pending; the scheduler will retry.')
        }
      }
      return safeError(res, 410, 'The test deadline has passed. Previously saved answers were preserved.')
    }
    const elapsedSeconds = Math.max(0, Math.floor((now - new Date(attempt.startedAt).getTime()) / 1000))
    if (!req.body.answers || typeof req.body.answers !== 'object' || Array.isArray(req.body.answers)) return safeError(res, 400, 'Attempt answers must be an object.')
    const answers = {}
    for (const [questionId, value] of Object.entries(req.body.answers)) {
      const optionCount = attempt.optionOrders[questionId]?.length || 0
      if (!attempt.questionIds.includes(questionId) || !Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) >= optionCount) {
        return safeError(res, 400, 'Attempt answers contain an invalid question or option.')
      }
      answers[questionId] = Number(value)
    }
    const updated = await db.updateMockTestAttempt(attempt._id, {
      answers,
      timeSpent: Math.min(elapsedSeconds, assignment.duration * 60),
      questionTimeSpent,
    })
    return res.json({ success: true, message: 'Attempt progress saved.', attempt: updated })
  } catch (error) {
    return safeError(res, error.status || 500, error.status ? error.message : 'Failed to save attempt progress.')
  }
})

studentRouter.post('/attempts/:attemptId/submit', validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    if (!UUID_RE.test(req.params.attemptId)) return safeError(res, 400, 'Invalid attempt ID.')
    const attempt = await db.getMockTestAttemptById(req.params.attemptId)
    if (!attempt || attempt.studentId !== studentIdFor(req)) return safeError(res, 404, 'Attempt not found.')
    const assignment = await db.getMockTestAssignmentById(attempt.assignmentId)
    if (!studentCanAccess(assignment, studentIdFor(req))) return safeError(res, 403, 'This assignment is no longer active.')
    const canViewResult = assignment.resultVisibility === 'immediate'
      || assignment.resultVisibility === 'after_close' && Date.now() >= new Date(assignment.endDateTime).getTime()
    if (attempt.status !== 'in_progress') {
      if (attempt.status === 'expired' || attempt.status === 'submitted') {
        let completedAttempt = attempt
        let result = attempt.resultId ? await db.getTestResultById(attempt.resultId) : null
        if (!result) {
          try {
            const recovered = await evaluateAndSaveMockTestAttempt(attempt, assignment)
            completedAttempt = recovered.attempt
            result = recovered.result
          } catch (error) {
            console.error(`[mock-test] Could not recover result for attempt ${attempt._id}:`, error.message)
            return safeError(res, 503, 'Your submission is saved; result finalization is in progress. Retry shortly.')
          }
        }
        if (result) {
          await notifyVisibleResult(result, canViewResult)
          return res.json({
            success: true,
            message: 'Your assigned time is over. Your test has been submitted.',
            attempt: attemptForResultVisibility(completedAttempt, canViewResult),
            ...(canViewResult ? { result } : {}),
          })
        }
      }
      return safeError(res, 409, attempt.status === 'expired' ? 'This attempt has expired.' : 'This attempt has already been submitted.')
    }
    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - new Date(attempt.startedAt).getTime()) / 1000))
    let questionTimeSpent
    try {
      questionTimeSpent = normalizeQuestionTimeSpent(req.body.questionTimeSpent, attempt, assignment.duration * 60)
    } catch (error) {
      return safeError(res, error.status || 400, error.message)
    }
    if (Date.now() >= new Date(assignment.endDateTime).getTime() || assignment.schedulingStatus === 'expired') {
      const deadline = Math.min(
        new Date(assignment.endDateTime).getTime(),
        new Date(attempt.startedAt).getTime() + assignment.duration * 60_000,
      )
      const expired = await db.expireMockTestAttempt(
        attempt._id,
        new Date(deadline).toISOString(),
        Math.max(0, Math.floor((deadline - new Date(attempt.startedAt).getTime()) / 1000)),
        questionTimeSpent,
      )
      let expiration = null
      if (expired) {
        try {
          expiration = await evaluateAndSaveMockTestAttempt(expired, assignment)
        } catch (error) {
          console.error(`Failed to evaluate expired mock-test attempt ${attempt._id}:`, error)
          return safeError(res, 503, 'The attempt expired and was saved. Result evaluation is pending; the scheduler will retry.')
        }
      }
      const completedAttempt = expiration?.attempt || await db.getMockTestAttemptById(attempt._id)
      const result = expiration?.result || (completedAttempt?.resultId
        ? await db.getTestResultById(completedAttempt.resultId)
        : null)
      if (completedAttempt?.status === 'expired' && result) {
        return res.json({
          success: true,
          message: 'Your assigned time is over. Your test is submitting now.',
          attempt: attemptForResultVisibility(completedAttempt, canViewResult),
          ...(canViewResult ? { result } : {}),
        })
      }
      return safeError(res, 503, 'Your assigned time is over. Your saved answers were preserved while submission is finalized.')
    }
    const timedOut = elapsedSeconds >= assignment.duration * 60
    const answers = timedOut ? attempt.answers : req.body.answers && typeof req.body.answers === 'object' ? req.body.answers : attempt.answers
    const timeSpent = Math.min(elapsedSeconds, assignment.duration * 60)
    let resultData
    try {
      resultData = await evaluateMockTestAttempt({ ...attempt, answers, timeSpent, questionTimeSpent }, assignment)
    } catch (error) {
      if (error.status) return safeError(res, error.status, error.message)
      throw error
    }
    const submittedAt = new Date().toISOString()
    const claimedAttempt = await db.claimMockTestAttemptSubmission(attempt._id, studentIdFor(req), {
      answers,
      timeSpent,
      questionTimeSpent,
      submittedAt,
      score: resultData.score,
    })
    if (!claimedAttempt) return safeError(res, 409, 'This attempt was already submitted.')
    let result
    try {
      result = await db.createTestResult({
        ...resultData,
        userId: studentIdFor(req),
        mockTestAttemptId: attempt._id,
      })
    } catch (error) {
      console.error(`[mock-test] Result creation failed for submitted attempt ${attempt._id}; the scheduler will retry:`, error.message)
      throw error
    }
    const submittedAttempt = await db.updateMockTestAttempt(attempt._id, { resultId: result._id })
    await notifyVisibleResult(result, canViewResult)
    return res.json({
      success: true,
      message: 'Mock test submitted successfully.',
      attempt: attemptForResultVisibility(submittedAttempt, canViewResult),
      ...(canViewResult ? { result } : {}),
    })
  } catch (error) {
    return safeError(res, error.status || 500, error.status ? error.message : 'Failed to submit mock test.', error.status ? error.message : 'Your attempt could not be submitted. Please retry.')
  }
})

module.exports = { adminRouter, studentRouter }
