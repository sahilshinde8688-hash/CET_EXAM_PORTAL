const express = require('express')
const router = express.Router()
const crypto = require('crypto')
const bcrypt = require('bcryptjs')
const db = require('../services/dbService')
const { protect, adminOnly } = require('../middleware/auth')
const { apiLimiter, passwordResetLimiter } = require('../middleware/rateLimit')
const { validateCsrfToken } = require('../middleware/csrf')
const emailNotifications = require('../services/emailNotificationService')
const { ADMIN_PASSWORD_POLICY_MESSAGE, isValidAdminPassword } = require('../utils/adminMfa')
const supabase = require('../config/supabase')
const { getAuthorizedAdminBranch, isSuperAdminUser, canAdminAccessUser } = require('../utils/adminRoles')

const denyCrossBranchUser = (req, res, user) => {
  if (canAdminAccessUser(req.user, user)) return false
  res.status(403).json({ success: false, message: 'Access denied: user belongs to another branch.' })
  return true
}

// Generate the next MHT-CET ID from the highest assigned number, not total
// users, because IDs can remain after users are deleted.
const generateMhcetId = async () => {
  const year = new Date().getFullYear()
  const users = await db.getAllUsers()
  const prefix = `MHC-${year}-`
  const maxNumber = users.reduce((max, user) => {
    const match = String(user.mhcetId || '').match(new RegExp(`^${prefix}(\\d+)$`))
    return match ? Math.max(max, Number(match[1])) : max
  }, 0)
  const num = String(maxNumber + 1).padStart(5, '0')
  return `MHC-${year}-${num}`
}

const isMhcetIdConflict = (error) => error?.code === '23505'
  && /users_mhcet_id_key|mhcet_id/i.test(String(error?.message || error?.details || ''))

const setupPreparationErrorMessage = error => {
  const message = String(error?.message || '')
  const code = String(error?.code || '')
  if (code === 'SETUP_TOKEN_KEY_MISMATCH') {
    return 'The existing setup link was encrypted with a different key. Restore the original key, or confirm issuing a new link to invalidate this unrecoverable link.'
  }
  if (/EMAIL_TOKEN_ENCRYPTION_KEY/.test(message)) {
    return 'Account setup encryption is not configured. Set EMAIL_TOKEN_ENCRYPTION_KEY (32+ characters) on both the API and scheduler services.'
  }
  if (/cannot be decrypted/i.test(message)) {
    return 'The existing setup link cannot be decrypted. Restore the original EMAIL_TOKEN_ENCRYPTION_KEY on the API and scheduler services.'
  }
  if (/account_setup_tokens|token_ciphertext|schema cache/i.test(message) || ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code)) {
    return 'The Supabase account-setup schema is missing or out of date. Apply the email-notification and account-setup migrations.'
  }
  return 'Account setup could not be prepared. Check the API logs for the setup-token operation and database error code.'
}

const approveStudent = async (user) => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const mhcetId = await generateMhcetId()
    try {
      const { password: temporaryPassword, ciphertext } = emailNotifications.createInitialTemporaryPassword(mhcetId)
      const approvedUser = await db.updateUser(user.id, {
        status: 'approved',
        mhcetId,
        password: await bcrypt.hash(temporaryPassword, 12),
        mhcetPassword: null,
        mustResetPassword: true,
        initialPasswordCiphertext: ciphertext,
        approvedAt: new Date().toISOString(),
      })
      return { user: approvedUser, mhcetId, initialPasswordCiphertext: ciphertext }
    } catch (error) {
      if (!isMhcetIdConflict(error) || attempt === 4) throw error
    }
  }

  throw new Error('Unable to assign a unique MHT-CET ID.')
}

// Student achievement records are server-owned and protected from duplicate XP awards.
router.get('/me/achievements', protect, apiLimiter, async (req, res) => {
  try {
    const userId = req.user.id || req.user._id
    const { data, error } = await supabase
      .from('student_achievement_records')
      .select('badge_id, earned_at, xp_awarded')
      .eq('user_id', userId)
      .order('earned_at', { ascending: false })
    if (error) {
      if (['42P01', 'PGRST205', 'PGRST204'].includes(error.code)) {
        return res.status(503).json({ success: false, message: 'Apply the student achievement records migration.' })
      }
      throw error
    }
    const records = data || []
    return res.json({
      success: true,
      records,
      xp: records.reduce((sum, record) => sum + Number(record.xp_awarded || 0), 0),
    })
  } catch (error) {
    console.error('[achievements] Could not load student achievements:', error)
    return res.status(500).json({ success: false, message: 'Achievement records could not be loaded.' })
  }
})

router.post('/me/achievements', protect, validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const userId = req.user.id || req.user._id
    const badgeId = typeof req.body?.badgeId === 'string' ? req.body.badgeId.trim().slice(0, 80) : ''
    if (!badgeId) return res.status(400).json({ success: false, message: 'A valid badge ID is required.' })
    const { data, error } = await supabase
      .from('student_achievement_records')
      .upsert({ user_id: userId, badge_id: badgeId, xp_awarded: 100 }, {
        onConflict: 'user_id,badge_id',
        ignoreDuplicates: true,
      })
      .select('badge_id, earned_at, xp_awarded')
      .maybeSingle()
    if (error) {
      if (['42P01', 'PGRST205', 'PGRST204'].includes(error.code)) {
        return res.status(503).json({ success: false, message: 'Apply the student achievement records migration.' })
      }
      throw error
    }
    return res.status(200).json({ success: true, newlyAwarded: Boolean(data), record: data || null })
  } catch (error) {
    console.error('[achievements] Could not persist student achievement:', error)
    return res.status(500).json({ success: false, message: 'Achievement could not be recorded.' })
  }
})

// GET /api/users/me — Profile of logged in user
router.get('/me', protect, apiLimiter, async (req, res) => {
  try {
    const user = await db.findMfaUserById(req.user.id || req.user._id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' })
    delete user.password
    delete user.mhcetPassword
    delete user.totpSecretEncrypted
    delete user.totpLastCounter
    delete user.backupCodeHashes
    return res.json(user)
  } catch (error) {
    console.error('Profile retrieval failed:', error.message || error)
    return res.status(503).json({ success: false, message: 'Unable to load your profile. Please try again.' })
  }
})

// PUT /api/users/profile — Update user profile
router.put('/profile', protect, validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const { name, email, phone, batch, examType, guardianEmail, parentResultEmailConsent } = req.body
    const userId = req.user.id || req.user._id

    const user = await db.findUserById(userId)
    if (!user) return res.status(404).json({ success: false, message: 'User not found' })

    const updates = {}

    if (email && email.toLowerCase() !== user.email.toLowerCase()) {
      const cleanEmail = email.toLowerCase().trim()
      const emailUser = await db.findUserByEmail(cleanEmail)
      if (emailUser && emailUser.id !== user.id) {
        return res.status(400).json({ success: false, message: 'Email already in use' })
      }
      updates.email = cleanEmail
    }

    if (phone && phone !== user.phone) {
      const cleanPhone = String(phone).trim()
      const allUsers = await db.getAllUsers()
      const phoneUser = allUsers.find((u) => u.phone === cleanPhone && u.id !== user.id)
      if (phoneUser) return res.status(400).json({ success: false, message: 'Phone number already in use' })
      updates.phone = cleanPhone
    }

    if (name) updates.name = String(name).trim().slice(0, 100)
    if (batch) updates.batch = Number(batch)
    if (examType !== undefined) {
      if (examType !== null && !['PCM', 'PCB', 'PCMB'].includes(examType)) {
        return res.status(400).json({ success: false, message: 'Exam category must be PCM, PCB, or PCMB.' })
      }
      updates.examType = examType
    }
    if (guardianEmail !== undefined) {
      const cleanGuardianEmail = String(guardianEmail || '').trim().toLowerCase()
      if (cleanGuardianEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanGuardianEmail)) {
        return res.status(400).json({ success: false, message: 'Enter a valid parent or guardian email address.' })
      }
      updates.guardianEmail = cleanGuardianEmail || null
    }
    if (parentResultEmailConsent !== undefined) {
      if (typeof parentResultEmailConsent !== 'boolean') {
        return res.status(400).json({ success: false, message: 'Parent email consent must be true or false.' })
      }
      updates.parentResultEmailConsent = parentResultEmailConsent
    }
    if (updates.parentResultEmailConsent === true && !(updates.guardianEmail || user.guardianEmail)) {
      return res.status(400).json({ success: false, message: 'Add a parent or guardian email before enabling parent result emails.' })
    }

    const updatedUser = await db.updateUser(user.id, updates)
    delete updatedUser.password
    delete updatedUser.mhcetPassword

    res.json({
      success: true,
      message: 'Profile updated successfully',
      user: updatedUser,
    })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// GET /api/users — ADMIN ONLY: list students
router.get('/', protect, adminOnly, apiLimiter, async (req, res) => {
  try {
    const { status, page, pageSize, search, branch, batch, classLevel } = req.query
    const isPaged = page !== undefined || pageSize !== undefined || search !== undefined || branch !== undefined || batch !== undefined || classLevel !== undefined
    if (isPaged) {
      const parsedPage = Number(page || 1)
      const parsedPageSize = Number(pageSize || 50)
      if (!Number.isInteger(parsedPage) || parsedPage < 1
        || !Number.isInteger(parsedPageSize) || parsedPageSize < 1 || parsedPageSize > 100) {
        return res.status(400).json({ success: false, message: 'Page must be positive and pageSize must be between 1 and 100.' })
      }
      if (status && !['pending', 'approved', 'rejected'].includes(String(status))) {
        return res.status(400).json({ success: false, message: 'Unsupported student status filter.' })
      }
      if (branch && branch !== 'All' && !['Byculla', 'Worli', 'Prabhadevi'].includes(String(branch))) {
        return res.status(400).json({ success: false, message: 'Unsupported student branch filter.' })
      }
      const authorizedBranch = getAuthorizedAdminBranch(req.user)
      if (authorizedBranch && (branch && branch !== 'All' && branch !== authorizedBranch)) {
        return res.status(403).json({ success: false, message: 'Access denied: outside your branch.' })
      }
      const effectiveBranch = authorizedBranch || (typeof branch === 'string' && branch !== 'All' ? branch : undefined)
      if (batch && batch !== 'All' && !['1', '2'].includes(String(batch))
        && (!/^\d{4}$/.test(String(batch)) || Number(batch) < 2000 || Number(batch) > 2100)) {
        return res.status(400).json({ success: false, message: 'Unsupported student batch filter.' })
      }
      if (classLevel && classLevel !== 'All' && !['Class 11', 'Class 12'].includes(String(classLevel))) {
        return res.status(400).json({ success: false, message: 'Unsupported student class filter.' })
      }

      const filters = {
        status: typeof status === 'string' ? status : undefined,
        search: typeof search === 'string' ? search : undefined,
        branch: effectiveBranch,
        batch: typeof batch === 'string' && batch !== 'All' ? Number(batch) : undefined,
        limit: parsedPageSize,
        offset: (parsedPage - 1) * parsedPageSize,
      }
      if (typeof classLevel === 'string' && classLevel !== 'All') filters.classLevel = classLevel
      const result = await db.getUsersPage(filters)
      const sanitizedUsers = result.users.map(user => {
        const userObj = { ...user, _id: user.id }
        delete userObj.password
        delete userObj.mhcetPassword
        return userObj
      })
      res.set('Cache-Control', 'private, no-store')
      return res.json({ users: sanitizedUsers, total: result.total, page: parsedPage, pageSize: parsedPageSize })
    }

    const authorizedBranch = getAuthorizedAdminBranch(req.user)
    const filter = { role: 'student', ...(authorizedBranch ? { branch: authorizedBranch } : {}) }
    if (status) filter.status = status
    const users = await db.getAllUsers(filter)
    const sanitizedUsers = users.map((u) => {
      const userObj = { ...u, _id: u.id }
      delete userObj.password
      delete userObj.mhcetPassword
      return userObj
    })
    res.json(sanitizedUsers)
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// GET /api/users/:id/report — ADMIN ONLY: one student's report data
router.get('/:id/report', protect, adminOnly, apiLimiter, async (req, res) => {
  try {
    const { from, to } = req.query
    const parseDate = (value, endOfDay) => {
      if (!value) return null
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
      const timestamp = Date.parse(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`)
      if (!Number.isFinite(timestamp)) return NaN
      return new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : NaN
    }
    const fromTime = parseDate(from, false)
    const toTime = parseDate(to, true)
    if ((from && !Number.isFinite(fromTime)) || (to && !Number.isFinite(toTime)) || (fromTime !== null && toTime !== null && fromTime > toTime)) {
      return res.status(400).json({ success: false, message: 'Select a valid report date range.' })
    }

    const student = await db.findUserById(req.params.id)
    if (!student || student.role !== 'student') {
      return res.status(404).json({ success: false, message: 'Student not found.' })
    }
    if (denyCrossBranchUser(req, res, student)) return
    const inRange = value => {
      const time = Date.parse(value || '')
      return Number.isFinite(time) && (fromTime === null || time >= fromTime) && (toTime === null || time <= toTime)
    }

    const [allResults, allAssignments] = await Promise.all([
      db.getTestResultsByUserId(student.id),
      db.getMockTestAssignments(),
    ])
    const results = allResults.filter(result => inRange(result.attemptedAt))
    const assignments = allAssignments.filter(assignment => {
      if (assignment.status !== 'active' || assignment.visibility === 'draft' || !Array.isArray(assignment.studentIds) || !assignment.studentIds.includes(String(student.id))) return false
      const startsAt = Date.parse(assignment.startDateTime)
      const endsAt = Date.parse(assignment.endDateTime)
      return (fromTime === null || endsAt >= fromTime) && (toTime === null || startsAt <= toTime)
    })

    const attemptsByAssignment = await Promise.all(assignments.map(assignment => db.getMockTestAttempts(assignment._id, student.id)))
    const attempts = attemptsByAssignment.flat()
      .filter(attempt => inRange(attempt.startedAt))
      .map(attempt => ({
        id: attempt._id,
        assignmentId: attempt.assignmentId,
        testName: assignments.find(assignment => assignment._id === attempt.assignmentId)?.mockTestName || 'Assigned Mock Test',
        status: attempt.status,
        attemptNumber: attempt.attemptNumber,
        startedAt: attempt.startedAt,
        submittedAt: attempt.submittedAt,
        score: attempt.score,
        totalMarks: attempt.totalMarks,
        resultId: attempt.resultId || null,
      }))

    const questionIds = [...new Set(results.flatMap(result => result.questionIds || []).map(String))]
    const questions = questionIds.length
      ? await db.getQuestions({ ids: questionIds }, { isAdmin: true })
      : []
    const questionsById = new Map(questions.map(question => [String(question._id), question]))
    const safeResults = results.map(result => {
      const subjectQuestionStats = new Map()
      for (const questionId of result.questionIds || []) {
        const question = questionsById.get(String(questionId))
        if (!question) continue
        const subject = question.subject || 'General'
        const stats = subjectQuestionStats.get(subject) || { totalQuestions: 0, correct: 0, incorrect: 0, unattempted: 0 }
        stats.totalQuestions += 1
        const selected = result.answers?.[String(questionId)]
        if (selected === undefined || selected === null) stats.unattempted += 1
        else if (Number(selected) === Number(question.correctIndex)) stats.correct += 1
        else stats.incorrect += 1
        subjectQuestionStats.set(subject, stats)
      }
      return {
        id: result._id,
        testName: result.testName,
        subject: result.subject,
        mockTestId: result.mockTestId || null,
        mockTestAttemptId: result.mockTestAttemptId || null,
        attemptedAt: result.attemptedAt,
        score: Number(result.score) || 0,
        totalMarks: Number(result.totalMarks) || 0,
        percentile: Number.isFinite(Number(result.percentile)) ? Number(result.percentile) : null,
        duration: Number(result.duration) || 0,
        correct: Number(result.correct) || 0,
        incorrect: Number(result.incorrect) || 0,
        unanswered: Number(result.unanswered) || 0,
        totalQuestions: Number(result.totalQuestions) || 0,
        subjectWiseScores: Array.isArray(result.subjectWiseScores) ? result.subjectWiseScores : [],
        subjectQuestionStats: Object.fromEntries(subjectQuestionStats),
      }
    })

    const safeStudent = { ...student }
    delete safeStudent.password
    delete safeStudent.mhcetPassword
    res.set('Cache-Control', 'private, no-store')
    return res.json({
      success: true,
      student: { ...safeStudent, _id: safeStudent.id },
      results: safeResults,
      assignments: assignments.map(assignment => ({
        id: assignment._id,
        testName: assignment.mockTestName,
        startDateTime: assignment.startDateTime,
        endDateTime: assignment.endDateTime,
        status: assignment.status,
        visibility: assignment.visibility,
      })),
      attempts,
      reportPeriod: { from: from || null, to: to || null },
    })
  } catch (err) {
    console.error('Failed to generate student report data:', err)
    return res.status(500).json({ success: false, message: 'Could not load student report data.' })
  }
})

router.get('/:id/temporary-password/status', protect, adminOnly, apiLimiter, async (req, res) => {
  try {
    const user = await db.findUserById(req.params.id)
    if (!user || user.role !== 'student') return res.status(404).json({ success: false, message: 'Student not found.' })
    if (denyCrossBranchUser(req, res, user)) return
    res.set('Cache-Control', 'no-store')
    return res.json({
      available: user.status === 'approved' && user.mustResetPassword === true && user.initialPasswordAvailable === true,
    })
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Could not check temporary password availability.' })
  }
})

router.get('/:id/temporary-password', protect, adminOnly, apiLimiter, async (req, res) => {
  try {
    const user = await db.findUserById(req.params.id)
    if (!user || user.role !== 'student') return res.status(404).json({ success: false, message: 'Student not found.' })
    if (denyCrossBranchUser(req, res, user)) return
    const credential = await emailNotifications.getInitialTemporaryPasswordForAdmin(user.id || user._id)
    res.set('Cache-Control', 'no-store')
    if (!credential.available) return res.json({ available: false, password: null })
    return res.json(credential)
  } catch (err) {
    console.error('[auth] Could not reveal initial temporary password:', err.message)
    return res.status(500).json({ success: false, message: 'Could not retrieve the temporary password.' })
  }
})

router.post('/:id/temporary-password/reset', protect, adminOnly, validateCsrfToken, passwordResetLimiter, async (req, res) => {
  if (req.body?.confirm !== true) {
    return res.status(400).json({ success: false, message: 'Explicit confirmation is required to reset this student’s password.' })
  }

  try {
    const user = await db.findUserById(req.params.id)
    if (!user || user.role !== 'student') {
      return res.status(404).json({ success: false, message: 'Student not found.' })
    }
    if (denyCrossBranchUser(req, res, user)) return
    if (user.status !== 'approved' || !user.mhcetId) {
      return res.status(400).json({ success: false, message: 'Only an approved student with an assigned CET ID can receive a temporary password.' })
    }

    const { password, ciphertext } = emailNotifications.createInitialTemporaryPassword(user.mhcetId)
    const updatedUser = await db.updateUser(user.id || user._id, {
      password: await bcrypt.hash(password, 12),
      mhcetPassword: null,
      mustResetPassword: true,
      initialPasswordCiphertext: ciphertext,
    })

    res.set('Cache-Control', 'no-store')
    let emailStatus = 'failed'
    try {
      const delivery = await emailNotifications.sendInitialTemporaryPassword(updatedUser, ciphertext, {
        idempotencyKey: `student-welcome-reset:${user.id || user._id}:${crypto.randomUUID()}`,
      })
      emailStatus = delivery.status
    } catch (emailError) {
      if (!emailError.emailDiagnosticLogged) {
        emailNotifications.logEmailFailure(emailError.operation || 'initial_password_email_enqueue', emailError)
      }
    }

    const emailMessages = {
      accepted: 'SMTP accepted the email; final mailbox delivery is not confirmed.',
      delivered: 'The email is marked delivered.',
      pending: 'The welcome email is queued for delivery.',
      disabled: 'Student welcome emails are disabled; share the temporary password with the student securely.',
      skipped: 'No email was sent; check the student’s email address and share the temporary password securely.',
      failed: 'The password was reset, but the email could not be sent. Share the temporary password with the student securely.',
      unknown: 'Email delivery could not be confirmed. Check the notification log before retrying.',
      cancelled: 'The email was not sent. Share the temporary password with the student securely.',
    }

    return res.json({
      success: true,
      available: true,
      password,
      emailStatus,
      message: `A new temporary password is active. ${emailMessages[emailStatus] || 'Review the email notification status.'}`,
    })
  } catch (err) {
    console.error('[auth] Could not reset student temporary password:', err.message)
    return res.status(500).json({ success: false, message: 'Could not reset the student’s temporary password.' })
  }
})

// POST /api/users/reset-password — Student resets password
router.post('/reset-password', protect, validateCsrfToken, passwordResetLimiter, async (req, res) => {
  try {
    const { newPassword } = req.body
    if (req.user.role === 'admin' && !req.user.mustResetPassword) {
      return res.status(403).json({
        success: false,
        message: 'Use Administrator Security settings to change your password.',
      })
    }
    if (req.user.role === 'admin' && !isValidAdminPassword(newPassword)) {
      return res.status(400).json({
        success: false,
        message: ADMIN_PASSWORD_POLICY_MESSAGE,
      })
    }
    if (typeof newPassword !== 'string' || !newPassword || newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' })
    }

    const userId = req.user.id || req.user._id
    const user = await db.findUserById(userId)
    if (!user) return res.status(404).json({ success: false, message: 'User not found' })

    const hashedPassword = await bcrypt.hash(String(newPassword), req.user.role === 'admin' ? 12 : 10)
    const updatedUser = await db.updateUser(userId, {
      password: hashedPassword,
      mhcetPassword: null,
      mustResetPassword: false,
      initialPasswordCiphertext: null,
    })

    delete updatedUser.password
    delete updatedUser.mhcetPassword
    try {
      await emailNotifications.sendPasswordChangedNotification(updatedUser)
    } catch (emailError) {
      console.error('[email] Could not queue password-change notification:', emailError.message)
    }

    res.json({
      success: true,
      message: 'Password reset successful',
      user: updatedUser,
    })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// GET /api/users/stats — ADMIN ONLY: dashboard stats
router.get('/stats', protect, adminOnly, apiLimiter, async (req, res) => {
  try {
    const { branch } = req.query
    const allowedBranches = ['Byculla', 'Worli', 'Prabhadevi']
    if (branch && branch !== 'All' && !allowedBranches.includes(String(branch))) {
      return res.status(400).json({ success: false, message: 'Unsupported student branch filter.' })
    }

    const authorizedBranch = getAuthorizedAdminBranch(req.user)
    if (!isSuperAdminUser(req.user) && !authorizedBranch) {
      return res.status(403).json({ success: false, message: 'A valid branch assignment is required to view registration statistics.' })
    }
    if (authorizedBranch && branch && branch !== 'All' && branch !== authorizedBranch) {
      return res.status(403).json({ success: false, message: 'Access denied: outside your branch.' })
    }

    const effectiveBranch = authorizedBranch || (typeof branch === 'string' && branch !== 'All' ? branch : undefined)
    const stats = await db.getStudentRegistrationStats(effectiveBranch)
    res.set('Cache-Control', 'private, no-store')
    res.json({ ...stats, total: stats.pending + stats.approved + stats.rejected })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// POST /api/users/:id/approve — ADMIN ONLY: approve student
router.post('/:id/approve', protect, adminOnly, validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const user = await db.findUserById(req.params.id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found' })
    if (denyCrossBranchUser(req, res, user)) return
    if (user.role !== 'student') return res.status(400).json({ success: false, message: 'Only student accounts can be approved.' })
    if (user.status === 'approved') return res.status(400).json({ success: false, message: 'Already approved' })

    const { user: updatedUser, mhcetId, initialPasswordCiphertext } = await approveStudent(user)

    const sanitizedUser = { ...updatedUser }
    delete sanitizedUser.password
    delete sanitizedUser.mhcetPassword

    let emailWarning = ''
    try {
      const delivery = await emailNotifications.sendInitialTemporaryPassword(updatedUser, initialPasswordCiphertext)
      if (['failed', 'unknown', 'skipped', 'cancelled', 'disabled'].includes(delivery.status)) {
        emailWarning = ` The account is approved, but the temporary password email status is ${delivery.status}. Use Resend setup email or check the email notification log.`
      }
    } catch (emailErr) {
      if (!emailErr.emailDiagnosticLogged) emailNotifications.logEmailFailure(emailErr.operation || 'student_welcome_enqueue', emailErr)
      emailWarning = ' The account is approved, but the temporary password email could not be queued. Use the resend setup email action if needed.'
    }

    res.json({
      success: true,
      message: `Student approved. MHT-CET ID: ${mhcetId}${emailWarning}`,
      mhcetId,
      user: sanitizedUser,
    })
  } catch (err) {
    if (err.operation && !err.emailDiagnosticLogged) emailNotifications.logEmailFailure(err.operation, err)
    res.status(500).json({ success: false, message: err.message })
  }
})

// POST /api/users/:id/resend-credentials — ADMIN ONLY: issue new credentials & email
router.post('/:id/resend-credentials', protect, adminOnly, validateCsrfToken, async (req, res) => {
  try {
    const user = await db.findUserById(req.params.id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found' })
    if (denyCrossBranchUser(req, res, user)) return
    if (user.role !== 'student') return res.status(400).json({ success: false, message: 'Only student accounts can receive setup credentials.' })
    if (user.status !== 'approved' || !user.mhcetId) {
      return res.status(400).json({ success: false, message: 'User is not approved yet' })
    }

    const invitation = await emailNotifications.createAccountSetupInvitation(user.id, {
      resetUnrecoverableToken: req.body?.resetUnrecoverableToken === true,
    })
    try {
      const delivery = await emailNotifications.sendStudentWelcome(user, invitation, { forceResend: true })
      const statusMessages = {
        accepted: `The SMTP server accepted the password setup email for ${user.email}. Final mailbox delivery is not confirmed; ask the student to check spam/junk if it does not arrive.`,
        delivered: `The password setup email for ${user.email} was marked delivered.`,
        pending: `The password setup email for ${user.email} is queued and awaiting delivery.`,
        failed: `The SMTP server could not send the password setup email. ${delivery.safe_error || 'Review the email notification log before retrying.'}`,
        unknown: `The SMTP server may have accepted the email, but CETNova could not confirm the result. ${delivery.safe_error || 'Check the recipient mailbox before retrying to avoid duplicates.'}`,
        cancelled: 'The password setup email was not sent because welcome emails are disabled in administrator settings.',
        disabled: 'Student welcome emails are disabled in administrator settings.',
        skipped: delivery.safe_error || 'The student does not have a valid email address.',
      }
      const success = ['accepted', 'delivered', 'pending', 'disabled'].includes(delivery.status)
      const statusCode = delivery.status === 'failed' ? 503
        : delivery.status === 'unknown' ? 502
          : delivery.status === 'skipped' || delivery.status === 'cancelled' ? 400
            : delivery.status === 'pending' ? 202 : 200
      res.status(statusCode).json({
        success,
        status: delivery.status,
        notificationId: delivery.notificationId,
        message: statusMessages[delivery.status] || 'Email delivery status is unavailable. Review the administrator notification log.',
      })
    } catch (emailErr) {
      if (!emailErr.emailDiagnosticLogged) emailNotifications.logEmailFailure(emailErr.operation || 'student_welcome_enqueue', emailErr)
      res.status(503).json({ success: false, message: 'The account setup link was created, but its email could not be queued. Please retry.' })
    }
  } catch (err) {
    if (err.operation && !err.emailDiagnosticLogged) emailNotifications.logEmailFailure(err.operation, err)
    if (err.code === 'SETUP_TOKEN_KEY_MISMATCH') {
      return res.status(409).json({
        success: false,
        code: err.code,
        message: setupPreparationErrorMessage(err),
      })
    }
    res.status(500).json({
      success: false,
      message: setupPreparationErrorMessage(err),
      ...(err.code ? { code: String(err.code).slice(0, 40) } : {}),
    })
  }
})

// POST /api/users/:id/reject — ADMIN ONLY: reject student
router.post('/:id/reject', protect, adminOnly, validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const { reason } = req.body
    const user = await db.findUserById(req.params.id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found' })
    if (denyCrossBranchUser(req, res, user)) return
    if (user.role !== 'student') return res.status(400).json({ success: false, message: 'Only student accounts can be rejected.' })

    const rejectionReason = reason || 'Application did not meet requirements'

    await emailNotifications.sendRejectionEmail(user, rejectionReason)
    await db.deleteUser(req.params.id)

    res.json({ success: true, message: 'Student rejected and removed.' })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// POST /api/users/bulk-approve — ADMIN ONLY: approve multiple students
router.post('/bulk-approve', protect, adminOnly, validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const { ids } = req.body
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'No student IDs provided' })
    }

    const users = []
    for (const id of ids) {
      const user = await db.findUserById(id)
      if (!user || user.role !== 'student') continue
      if (denyCrossBranchUser(req, res, user)) return
      users.push(user)
    }

    const results = []
    let emailFailures = 0
    for (const user of users) {
      try {
        if (user.status === 'approved') continue

        const { user: updatedUser, initialPasswordCiphertext } = await approveStudent(user)

        const sanitized = { ...updatedUser }
        delete sanitized.password
        delete sanitized.mhcetPassword

        try {
          const delivery = await emailNotifications.sendInitialTemporaryPassword(updatedUser, initialPasswordCiphertext)
          if (!['accepted', 'delivered', 'pending'].includes(delivery.status)) emailFailures += 1
        } catch (emailError) {
          emailFailures += 1
          if (!emailError.emailDiagnosticLogged) emailNotifications.logEmailFailure(emailError.operation || 'bulk_student_welcome_enqueue', emailError)
        }

        results.push(sanitized)
      } catch (innerErr) {
        console.error(`Error approving user ${user.id}:`, innerErr.message)
      }
    }

    res.json({
      success: true,
      count: results.length,
      message: `Successfully approved ${results.length} student(s).${emailFailures ? ` ${emailFailures} temporary password email(s) were not confirmed; check the email notification log.` : ''}`,
      users: results,
    })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// POST /api/users/bulk-reject — ADMIN ONLY: reject multiple students
router.post('/bulk-reject', protect, adminOnly, validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const { ids, reason } = req.body
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'No student IDs provided' })
    }

    const users = []
    for (const id of ids) {
      const user = await db.findUserById(id)
      if (!user || user.role !== 'student') continue
      if (denyCrossBranchUser(req, res, user)) return
      users.push(user)
    }

    let count = 0
    for (const user of users) {
      try {
        await emailNotifications.sendRejectionEmail(
          user,
          reason || 'Application did not meet requirements',
        )
        await db.deleteUser(user.id)
        count++
      } catch (innerErr) {
        console.error(`Error rejecting user ${user.id}:`, innerErr.message)
      }
    }

    res.json({
      success: true,
      count,
      message: `Successfully rejected ${count} applicant(s).`,
    })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// GET /api/users/export — ADMIN ONLY: Export students to Excel (.xlsx) batch-wise
router.get('/export', protect, adminOnly, async (req, res) => {
  try {
    const ExcelJS = require('exceljs')
    const { batch, status } = req.query
    const filter = { role: 'student' }
    if (status && status !== 'All') filter.status = status
    if (batch && batch !== 'All') filter.batch = Number(batch)

    const students = await db.getAllUsers(filter)

    const formatRow = (s) => ({
      'Name of the student': s.name || '',
      'Email ID': s.email || '',
      'Student Unique No.': s.mhcetId || s.id || 'Pending',
      'Username': s.mhcetId || s.email || '',
      'Batch': s.batch ? `Batch ${s.batch}` : 'N/A',
      'Branch': s.branch || 'N/A',
      'Phone Number': s.phone || 'N/A',
      'Status': s.status ? (s.status.charAt(0).toUpperCase() + s.status.slice(1)) : 'Pending',
      'Registered Date': s.createdAt ? new Date(s.createdAt).toLocaleDateString('en-IN') : 'N/A',
    })

    const wb = new ExcelJS.Workbook()
    const rows = students.map(formatRow)
    const wsAll = wb.addWorksheet('All Students')
    const colWidths = [25, 28, 20, 20, 14, 16, 16, 14, 16]
    if (rows.length) {
      wsAll.columns = Object.keys(rows[0]).map((key, index) => ({
        header: key,
        key,
        width: colWidths[index] || 20,
      }))
      rows.forEach(row => wsAll.addRow(row))
    }

    // Add separate tabs for each batch
    const distinctBatches = [...new Set(students.map((s) => s.batch).filter(Boolean))].sort()
    distinctBatches.forEach((b) => {
      const batchStudents = students.filter((s) => s.batch === b)
      if (batchStudents.length > 0) {
        const batchRows = batchStudents.map(formatRow)
        const wsBatch = wb.addWorksheet(`Batch ${b}`)
        wsBatch.columns = Object.keys(batchRows[0]).map((key, index) => ({
          header: key,
          key,
          width: colWidths[index] || 20,
        }))
        batchRows.forEach(row => wsBatch.addRow(row))
      }
    })
    const buffer = await wb.xlsx.writeBuffer()
    const filename = `Students_Export_${batch ? `Batch_${batch}` : 'All_Batches'}_${new Date().toISOString().slice(0, 10)}.xlsx`

    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.send(buffer)
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// PUT /api/users/:id — ADMIN ONLY: update any student details
router.put('/:id', protect, adminOnly, validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const { name, email, phone, branch, batch, classLevel, status } = req.body
    const user = await db.findUserById(req.params.id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found' })
    const authorizedBranch = getAuthorizedAdminBranch(req.user)
    if (authorizedBranch && user.branch !== authorizedBranch) {
      return res.status(403).json({ success: false, message: 'Access denied: user belongs to another branch.' })
    }
    if (authorizedBranch && branch && branch !== authorizedBranch) {
      return res.status(403).json({ success: false, message: 'Branch administrators cannot move users to another branch.' })
    }
    if (!isSuperAdminUser(req.user) && req.body.branchId) {
      return res.status(403).json({ success: false, message: 'Only the Super Admin can change branch_id.' })
    }

    const updates = {}
    if (name) updates.name = String(name).trim().slice(0, 100)
    if (email) updates.email = String(email).trim().toLowerCase()
    if (phone) updates.phone = String(phone).trim()
    if (branch) updates.branch = branch
    if (batch) updates.batch = Number(batch)
    if (classLevel !== undefined) {
      if (classLevel !== null && !['Class 11', 'Class 12'].includes(classLevel)) {
        return res.status(400).json({ success: false, message: 'Select a valid class.' })
      }
      updates.classLevel = classLevel
    }
    if (status) updates.status = status

    const updatedUser = await db.updateUser(req.params.id, updates)
    delete updatedUser.password
    delete updatedUser.mhcetPassword

    res.json({
      success: true,
      message: 'Student updated successfully',
      user: updatedUser,
    })
  } catch (err) {
    res.status(500).json({ success: false, message: err.message })
  }
})

// DELETE /api/users/:id — ADMIN ONLY: delete student
router.delete('/:id', protect, adminOnly, validateCsrfToken, apiLimiter, async (req, res) => {
  try {
    const user = await db.findUserById(req.params.id)
    if (!user) return res.status(404).json({ success: false, message: 'User not found' })
    const authorizedBranch = getAuthorizedAdminBranch(req.user)
    if (authorizedBranch && user.branch !== authorizedBranch) {
      return res.status(403).json({ success: false, message: 'Access denied: user belongs to another branch.' })
    }
    if (user.role !== 'student') {
      return res.status(400).json({ success: false, message: 'Only student accounts can be permanently deleted here.' })
    }

    const deleted = await db.deleteStudentAccount(user.id || user._id)
    if (!deleted) return res.status(404).json({ success: false, message: 'Student account was not found or was already deleted.' })

    return res.json({
      success: true,
      deleted: true,
      message: 'Student account and associated data were permanently deleted. The email can now be reused.',
    })
  } catch (error) {
    console.error('Failed to permanently delete student account:', error.message)
    res.status(500).json({ success: false, message: 'Could not permanently delete the student account and its associated data.' })
  }
})

module.exports = router