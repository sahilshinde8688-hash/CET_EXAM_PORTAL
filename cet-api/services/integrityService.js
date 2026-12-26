const crypto = require('crypto')
const supabase = require('../config/supabase')
const db = require('./dbService')
const { compareText } = require('./integrityTextSimilarity')
const { hasIntegrityReviewerScope, canAccessIntegritySubmission } = require('../utils/integrityAccess')
const { getAuthorizedAdminBranch } = require('../utils/adminRoles')

const BRANCHES = new Set(['Byculla', 'Worli', 'Prabhadevi'])
const MAX_CONTENT_LENGTH = 60_000
const MAX_COMPARISON_SUBMISSIONS = 100
const MAX_COMPARISON_REFERENCES = 50
const METHOD_VERSION = 'word-shingle-v1'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const REVIEW_DECISIONS = new Set(['no_concern', 'follow_up', 'similarity_confirmed'])
const FOLLOW_UP_STATUSES = new Set(['none', 'student_contacted', 'additional_context_requested', 'resolved'])

const makeError = (status, message, code) => Object.assign(new Error(message), { status, code })
const actorId = user => user?.id || user?._id
const asText = value => typeof value === 'string' ? value.trim() : ''
const ensureUuid = (value, label) => {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw makeError(400, `${label} is invalid.`, 'INVALID_ID')
  }
  return value
}
const checked = (result, message) => {
  if (result.error) {
    console.error(`[integrity] ${message}:`, result.error.message)
    throw makeError(503, message, 'INTEGRITY_STORAGE_UNAVAILABLE')
  }
  return result.data
}
const normalizeScope = scope => ({
  branch: scope.branch,
  batch: Number(scope.batch),
})
const toAssignment = row => ({
  id: row.id,
  title: row.title,
  courseLabel: row.course_label,
  instructions: row.instructions || '',
  branch: row.branch,
  batch: Number(row.batch),
  createdBy: row.created_by,
  isActive: row.is_active,
  createdAt: row.created_at,
  referenceCount: Number(row.reference_count || 0),
})
const toScope = row => ({
  id: row.id,
  reviewerId: row.reviewer_id,
  reviewerName: row.reviewer_name || '',
  reviewerEmail: row.reviewer_email || '',
  branch: row.branch,
  batch: Number(row.batch),
  createdAt: row.created_at,
})
const toSubmissionSummary = row => ({
  id: row.id,
  assignmentId: row.assignment_id,
  studentId: row.student_id,
  studentName: row.student_name || '',
  assignmentTitle: row.assignment_title || '',
  courseLabel: row.course_label || '',
  branch: row.branch,
  batch: Number(row.batch),
  sourceType: row.source_type,
  submittedAt: row.submitted_at,
  expiresAt: row.expires_at,
  findingCount: Number(row.finding_count || 0),
  latestDecision: row.latest_decision || null,
  pendingReviewRequest: Boolean(row.pending_review_request),
})
const toFinding = (row, isStudent) => ({
  id: row.id,
  findingType: row.finding_type,
  methodVersion: row.engine_version,
  sourceKind: row.source_kind,
  sourceLabel: row.source_kind === 'submission' && isStudent
    ? 'Another response in this assignment'
    : row.source_label,
  overlapPercent: Number(row.overlap_percent),
  evidence: Array.isArray(row.evidence)
    ? row.evidence.map(item => isStudent
      ? { submissionPassage: item.submissionPassage }
      : item)
    : [],
  ...(!isStudent && row.source_submission_id
    ? { sourceSubmissionId: row.source_submission_id }
    : {}),
})
const toReview = row => ({
  id: row.id,
  reviewerId: row.reviewer_id,
  decision: row.decision,
  rationale: row.rationale,
  followUpStatus: row.follow_up_status,
  reviewedAt: row.reviewed_at,
})
const toReviewRequest = row => ({
  id: row.id,
  studentId: row.student_id,
  explanation: row.explanation,
  status: row.status,
  response: row.response || '',
  respondedBy: row.responded_by || null,
  createdAt: row.created_at,
  respondedAt: row.responded_at || null,
})

const getRows = async (query, message) => checked(await query, message) || []
const getMaybeSingle = async (query, message) => checked(await query, message)

const getScopesForUser = async user => {
  if (user?.role !== 'teacher') return []
  const rows = await getRows(
    supabase.from('integrity_reviewer_scopes')
      .select('branch,batch')
      .eq('reviewer_id', actorId(user))
      .limit(200),
    'Reviewer scopes could not be loaded.',
  )
  return rows.map(normalizeScope)
}

const requireReviewerScope = async (user, cohort) => {
  if (!['admin', 'teacher'].includes(user?.role)) {
    throw makeError(403, 'Only assigned teachers and administrators may review integrity findings.', 'REVIEWER_REQUIRED')
  }
  const scopes = await getScopesForUser(user)
  if (!hasIntegrityReviewerScope(user, scopes, cohort)) {
    throw makeError(404, 'The requested integrity record is not available.', 'INTEGRITY_NOT_FOUND')
  }
  return scopes
}

const getAssignmentRow = async assignmentId => {
  ensureUuid(assignmentId, 'Assignment ID')
  return getMaybeSingle(
    supabase.from('integrity_assignments').select('*').eq('id', assignmentId).maybeSingle(),
    'The assignment could not be loaded.',
  )
}

const getSubmissionRow = async submissionId => {
  ensureUuid(submissionId, 'Submission ID')
  const row = await getMaybeSingle(
    supabase.from('integrity_submissions').select('*').eq('id', submissionId).maybeSingle(),
    'The submission could not be loaded.',
  )
  if (!row || Date.parse(row.expires_at) <= Date.now()) return null
  return row
}

const audit = async (user, action, targetId = null, metadata = {}) => {
  checked(await supabase.from('integrity_audit_events').insert({
    actor_id: actorId(user) || null,
    action,
    target_id: targetId,
    metadata,
  }), 'The integrity audit event could not be recorded.')
}

const getReferenceCounts = async assignmentIds => {
  if (!assignmentIds.length) return new Map()
  const rows = await getRows(
    supabase.from('integrity_references')
      .select('assignment_id')
      .in('assignment_id', assignmentIds)
      .gt('expires_at', new Date().toISOString()),
    'Approved references could not be loaded.',
  )
  return rows.reduce((counts, row) => {
    counts.set(row.assignment_id, (counts.get(row.assignment_id) || 0) + 1)
    return counts
  }, new Map())
}

const listAssignments = async user => {
  if (!['student', 'teacher', 'admin'].includes(user?.role)) {
    throw makeError(403, 'Access denied.', 'INTEGRITY_ACCESS_DENIED')
  }
  const allRows = await getRows(
    supabase.from('integrity_assignments')
      .select('*')
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(500),
    'Assignments could not be loaded.',
  )
  let visibleRows = allRows
  if (user.role === 'student') {
    visibleRows = allRows.filter(row =>
      row.branch === user.branch && Number(row.batch) === Number(user.batch))
  } else if (user.role === 'teacher') {
    const scopes = await getScopesForUser(user)
    visibleRows = allRows.filter(row => hasIntegrityReviewerScope(user, scopes, row))
  } else if (user.role === 'admin') {
    const branch = getAuthorizedAdminBranch(user)
    if (branch) visibleRows = allRows.filter(row => row.branch === branch)
  }
  const counts = await getReferenceCounts(visibleRows.map(row => row.id))
  await audit(user, 'assignments_listed', null, { role: user.role, count: visibleRows.length })
  return visibleRows.map(row => toAssignment({
    ...row,
    reference_count: counts.get(row.id) || 0,
  }))
}

const createAssignment = async (user, body) => {
  if (!['teacher', 'admin'].includes(user?.role)) {
    throw makeError(403, 'Only assigned teachers and administrators may create assignments.', 'REVIEWER_REQUIRED')
  }
  const title = asText(body?.title)
  const courseLabel = asText(body?.courseLabel)
  const instructions = typeof body?.instructions === 'string' ? body.instructions.trim() : ''
  const branch = body?.branch
  const batch = Number(body?.batch)
  if (!title || title.length > 160 || !courseLabel || courseLabel.length > 120 || instructions.length > 4000) {
    throw makeError(400, 'Enter a title, course label, and instructions within the stated limits.', 'INVALID_ASSIGNMENT')
  }
  if (!BRANCHES.has(branch) || !Number.isSafeInteger(batch) || batch < 1) {
    throw makeError(400, 'Select a valid branch and batch.', 'INVALID_COHORT')
  }
  const authorizedBranch = getAuthorizedAdminBranch(user)
  if (authorizedBranch && branch !== authorizedBranch) {
    throw makeError(403, 'A branch administrator cannot create assignments for another branch.', 'BRANCH_ACCESS_DENIED')
  }
  await requireReviewerScope(user, { branch, batch })
  const row = checked(await supabase.from('integrity_assignments').insert({
    title,
    course_label: courseLabel,
    instructions,
    branch,
    batch,
    created_by: actorId(user),
  }).select('*').single(), 'The assignment could not be saved.')
  await audit(user, 'assignment_created', row.id, { branch, batch })
  return toAssignment(row)
}

const addApprovedReference = async (user, assignmentId, body) => {
  const assignment = await getAssignmentRow(assignmentId)
  if (!assignment || !assignment.is_active) {
    throw makeError(404, 'The requested assignment is not available.', 'INTEGRITY_NOT_FOUND')
  }
  await requireReviewerScope(user, assignment)
  const title = asText(body?.title)
  const content = typeof body?.content === 'string' ? body.content.trim() : ''
  if (!title || title.length > 160 || !content || content.length > MAX_CONTENT_LENGTH) {
    throw makeError(400, 'Enter a reference title and text of up to 60,000 characters.', 'INVALID_REFERENCE')
  }
  const row = checked(await supabase.from('integrity_references').insert({
    assignment_id: assignmentId,
    title,
    content,
    created_by: actorId(user),
  }).select('id,title,created_at,expires_at').single(), 'The approved reference could not be saved.')
  await audit(user, 'reference_added', assignmentId, { referenceId: row.id })
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  }
}

const listReviewerScopes = async user => {
  if (!['admin', 'teacher'].includes(user?.role)) {
    throw makeError(403, 'Only assigned teachers and administrators may view teacher scopes.', 'REVIEWER_REQUIRED')
  }
  let query = supabase.from('integrity_reviewer_scopes')
      .select('id,reviewer_id,branch,batch,created_at')
      .order('created_at', { ascending: false })
      .limit(500)
  if (user.role === 'teacher') query = query.eq('reviewer_id', actorId(user))
  const rows = await getRows(query, 'Teacher reviewer scopes could not be loaded.')
  const reviewerRows = rows.length
    ? await getRows(supabase.from('users')
      .select('id,name,email')
      .in('id', [...new Set(rows.map(row => row.reviewer_id))]), 'Reviewer accounts could not be loaded.')
    : []
  const reviewersById = new Map(reviewerRows.map(reviewer => [reviewer.id, reviewer]))
  await audit(user, 'reviewer_scopes_listed', null, { count: rows.length })
  return rows.map((row, index) => toScope({
    ...row,
    reviewer_name: reviewersById.get(row.reviewer_id)?.name || '',
    reviewer_email: reviewersById.get(row.reviewer_id)?.email || '',
  }))
}

const assignReviewerScope = async (user, body) => {
  if (user?.role !== 'admin') {
    throw makeError(403, 'Administrator access is required to manage teacher scopes.', 'ADMIN_REQUIRED')
  }
  const email = asText(body?.email).toLowerCase()
  const branch = body?.branch
  const batch = Number(body?.batch)
  if (!email || email.length > 254 || !BRANCHES.has(branch)
    || !Number.isSafeInteger(batch) || batch < 1) {
    throw makeError(400, 'Enter an account email and a valid branch and batch.', 'INVALID_REVIEWER_SCOPE')
  }
  const reviewer = await db.findUserByEmail(email)
  if (!reviewer || reviewer.role === 'admin' || reviewer.status !== 'approved') {
    throw makeError(404, 'An approved student or teacher account with that email could not be found.', 'REVIEWER_NOT_FOUND')
  }
  if (!['student', 'teacher'].includes(reviewer.role)) {
    throw makeError(400, 'This account cannot be assigned as an integrity reviewer.', 'INVALID_REVIEWER')
  }
  const row = checked(await supabase.rpc('assign_integrity_reviewer_scope', {
    p_reviewer_id: actorId(reviewer),
    p_branch: branch,
    p_batch: batch,
    p_created_by: actorId(user),
  }), 'The teacher reviewer scope could not be saved.')
  return toScope({
    ...row,
    reviewer_name: reviewer.name,
    reviewer_email: reviewer.email,
  })
}

const removeReviewerScope = async (user, scopeId) => {
  if (user?.role !== 'admin') {
    throw makeError(403, 'Administrator access is required to manage teacher scopes.', 'ADMIN_REQUIRED')
  }
  ensureUuid(scopeId, 'Reviewer scope ID')
  const row = getMaybeSingle(
    supabase.from('integrity_reviewer_scopes')
      .delete()
      .eq('id', scopeId)
      .select('id,reviewer_id')
      .maybeSingle(),
    'The teacher reviewer scope could not be removed.',
  )
  const deleted = await row
  if (!deleted) throw makeError(404, 'The reviewer scope was not found.', 'INTEGRITY_NOT_FOUND')
  await audit(user, 'reviewer_scope_removed', scopeId, {})
  return { id: scopeId }
}

const validateSubmissionContent = (content, sourceType) => {
  if (!['text', 'pdf'].includes(sourceType)) {
    throw makeError(400, 'Only plain text and PDF submissions are supported.', 'INVALID_SOURCE_TYPE')
  }
  if (typeof content !== 'string' || !content.trim() || content.length > MAX_CONTENT_LENGTH) {
    throw makeError(400, 'A readable answer of up to 60,000 characters is required.', 'INVALID_SUBMISSION')
  }
  return content.trim()
}

const buildFinding = (match, source) => {
  const expiresAt = Math.min(
    Date.parse(source.expiresAt),
    Date.now() + 90 * 24 * 60 * 60 * 1000,
  )
  const sourceKind = source.kind
  return {
    finding_type: match.findingType,
    engine_version: METHOD_VERSION,
    source_kind: sourceKind,
    source_submission_id: sourceKind === 'submission' ? source.id : null,
    reference_id: sourceKind === 'reference' ? source.id : null,
    source_label: sourceKind === 'reference'
      ? source.title
      : `Another response submitted ${new Date(source.submittedAt).toLocaleDateString('en-IN')}`,
    overlap_percent: match.overlapPercent,
    evidence: match.passages,
    expires_at: new Date(expiresAt).toISOString(),
  }
}

const createSubmission = async (user, assignmentId, content, sourceType) => {
  if (user?.role !== 'student') {
    throw makeError(403, 'Only students may submit answers.', 'STUDENT_REQUIRED')
  }
  ensureUuid(assignmentId, 'Assignment ID')
  const safeContent = validateSubmissionContent(content, sourceType)
  const assignment = await getAssignmentRow(assignmentId)
  if (!assignment || !assignment.is_active
    || assignment.branch !== user.branch
    || Number(assignment.batch) !== Number(user.batch)) {
    throw makeError(404, 'The requested assignment is not available.', 'INTEGRITY_NOT_FOUND')
  }

  const now = new Date().toISOString()
  const [otherSubmissions, references] = await Promise.all([
    getRows(
      supabase.from('integrity_submissions')
        .select('id,student_id,content,submitted_at,expires_at')
        .eq('assignment_id', assignmentId)
        .neq('student_id', actorId(user))
        .gt('expires_at', now)
        .order('submitted_at', { ascending: false })
        .limit(MAX_COMPARISON_SUBMISSIONS),
      'Existing submissions could not be compared.',
    ),
    getRows(
      supabase.from('integrity_references')
        .select('id,title,content,expires_at')
        .eq('assignment_id', assignmentId)
        .gt('expires_at', now)
        .order('created_at', { ascending: false })
        .limit(MAX_COMPARISON_REFERENCES),
      'Approved references could not be compared.',
    ),
  ])
  const findings = []
  for (const other of otherSubmissions) {
    const [match] = compareText(safeContent, other.content)
    if (match) {
      findings.push(buildFinding(match, {
        kind: 'submission',
        id: other.id,
        submittedAt: other.submitted_at,
        expiresAt: other.expires_at,
      }))
    }
  }
  for (const reference of references) {
    const [match] = compareText(safeContent, reference.content)
    if (match) {
      findings.push(buildFinding(match, {
        kind: 'reference',
        id: reference.id,
        title: reference.title,
        expiresAt: reference.expires_at,
      }))
    }
  }

  const submissionId = crypto.randomUUID()
  checked(await supabase.rpc('create_integrity_submission', {
    p_submission_id: submissionId,
    p_assignment_id: assignmentId,
    p_student_id: actorId(user),
    p_source_type: sourceType,
    p_content: safeContent,
    p_findings: findings,
  }), 'The submission and its analysis could not be saved.')
  return getSubmission(user, submissionId)
}

const listSubmissions = async user => {
  if (!['student', 'teacher', 'admin'].includes(user?.role)) {
    throw makeError(403, 'Access denied.', 'INTEGRITY_ACCESS_DENIED')
  }
  const now = new Date().toISOString()
  let query = supabase.from('integrity_submissions')
    .select('id,assignment_id,student_id,source_type,submitted_at,expires_at')
    .gt('expires_at', now)
    .order('submitted_at', { ascending: false })
    .limit(200)
  if (user.role === 'student') {
    query = query.eq('student_id', actorId(user))
  } else if (user.role === 'teacher') {
    const assignments = await listAssignments(user)
    const assignmentIds = assignments.map(assignment => assignment.id)
    if (assignmentIds.length === 0) {
      await audit(user, 'submissions_listed', null, { role: user.role, count: 0 })
      return []
    }
    query = query.in('assignment_id', assignmentIds)
  } else if (user.role === 'admin') {
    const branch = getAuthorizedAdminBranch(user)
    if (branch) {
      const assignments = await listAssignments(user)
      const assignmentIds = assignments.map(assignment => assignment.id)
      if (assignmentIds.length === 0) {
        await audit(user, 'submissions_listed', null, { role: user.role, count: 0 })
        return []
      }
      query = query.in('assignment_id', assignmentIds)
    }
  }
  const rows = await getRows(query, 'Integrity submissions could not be loaded.')
  if (!rows.length) {
    await audit(user, 'submissions_listed', null, { role: user.role, count: 0 })
    return []
  }
  const assignmentIds = [...new Set(rows.map(row => row.assignment_id))]
  const studentIds = [...new Set(rows.map(row => row.student_id))]
  const [assignments, students, findings, reviews, requests] = await Promise.all([
    getRows(supabase.from('integrity_assignments')
      .select('id,title,course_label,branch,batch')
      .in('id', assignmentIds), 'Assignment details could not be loaded.'),
    user.role === 'student'
      ? Promise.resolve([])
      : getRows(supabase.from('users')
        .select('id,name')
        .in('id', studentIds), 'Student details could not be loaded.'),
    getRows(supabase.from('integrity_findings')
      .select('submission_id')
      .in('submission_id', rows.map(row => row.id))
      .gt('expires_at', now), 'Finding summaries could not be loaded.'),
    getRows(supabase.from('integrity_reviews')
      .select('submission_id,decision,reviewed_at')
      .in('submission_id', rows.map(row => row.id))
      .order('reviewed_at', { ascending: false }), 'Review summaries could not be loaded.'),
    getRows(supabase.from('integrity_review_requests')
      .select('submission_id,status')
      .in('submission_id', rows.map(row => row.id)), 'Review requests could not be loaded.'),
  ])
  const assignmentById = new Map(assignments.map(item => [item.id, item]))
  const studentById = new Map(students.map(item => [item.id, item]))
  const findingCounts = findings.reduce((map, item) => map.set(item.submission_id, (map.get(item.submission_id) || 0) + 1), new Map())
  const latestReviews = new Map()
  for (const review of reviews) {
    if (!latestReviews.has(review.submission_id)) latestReviews.set(review.submission_id, review.decision)
  }
  const pendingRequests = new Set(requests.filter(item => item.status === 'pending').map(item => item.submission_id))
  await audit(user, 'submissions_listed', null, { role: user.role, count: rows.length })
  return rows.map(row => {
    const assignment = assignmentById.get(row.assignment_id) || {}
    return toSubmissionSummary({
      ...row,
      student_name: studentById.get(row.student_id)?.name,
      assignment_title: assignment.title,
      course_label: assignment.course_label,
      branch: assignment.branch,
      batch: assignment.batch,
      finding_count: findingCounts.get(row.id) || 0,
      latest_decision: latestReviews.get(row.id),
      pending_review_request: pendingRequests.has(row.id),
    })
  })
}

const getSubmission = async (user, submissionId) => {
  const submission = await getSubmissionRow(submissionId)
  if (!submission) throw makeError(404, 'The requested submission is not available.', 'INTEGRITY_NOT_FOUND')
  const assignment = await getAssignmentRow(submission.assignment_id)
  if (!assignment) throw makeError(404, 'The requested submission is not available.', 'INTEGRITY_NOT_FOUND')
  const scopes = user?.role === 'teacher' ? await getScopesForUser(user) : []
  if (!canAccessIntegritySubmission(user, submission, assignment, scopes)) {
    throw makeError(404, 'The requested submission is not available.', 'INTEGRITY_NOT_FOUND')
  }
  const isStudent = user.role === 'student'
    && String(actorId(user)) === String(submission.student_id)
  const now = new Date().toISOString()
  const [findings, reviews, requests, student] = await Promise.all([
    getRows(supabase.from('integrity_findings')
      .select('*')
      .eq('submission_id', submission.id)
      .gt('expires_at', now)
      .order('overlap_percent', { ascending: false }), 'Integrity findings could not be loaded.'),
    getRows(supabase.from('integrity_reviews')
      .select('*')
      .eq('submission_id', submission.id)
      .order('reviewed_at', { ascending: false }), 'Teacher reviews could not be loaded.'),
    getRows(supabase.from('integrity_review_requests')
      .select('*')
      .eq('submission_id', submission.id)
      .order('created_at', { ascending: false }), 'Student review requests could not be loaded.'),
    isStudent
      ? Promise.resolve(null)
      : getMaybeSingle(supabase.from('users')
        .select('id,name')
        .eq('id', submission.student_id)
        .maybeSingle(), 'Student details could not be loaded.'),
  ])
  await audit(user, 'submission_viewed', submission.id, { role: user.role })
  return {
    submission: {
      id: submission.id,
      assignmentId: assignment.id,
      assignmentTitle: assignment.title,
      courseLabel: assignment.course_label,
      branch: assignment.branch,
      batch: Number(assignment.batch),
      studentId: isStudent ? undefined : submission.student_id,
      studentName: student?.name || undefined,
      sourceType: submission.source_type,
      content: submission.content,
      submittedAt: submission.submitted_at,
      expiresAt: submission.expires_at,
    },
    findings: findings.map(row => toFinding(row, isStudent)),
    reviews: reviews.map(toReview),
    reviewRequests: requests
      .filter(row => !isStudent || String(row.student_id) === String(actorId(user)))
      .map(toReviewRequest),
    limitations: 'Text overlap is an indicator for human review, not proof of plagiarism or misconduct. The method uses normalized four-word shingles and compares at most the 100 most recent responses and 50 approved references for this assignment. Short answers, heavy paraphrasing, formula-heavy answers, and some language patterns may not compare reliably. No match is not proof of originality.',
  }
}

const addReview = async (user, submissionId, body) => {
  const submission = await getSubmissionRow(submissionId)
  if (!submission) throw makeError(404, 'The requested submission is not available.', 'INTEGRITY_NOT_FOUND')
  const assignment = await getAssignmentRow(submission.assignment_id)
  await requireReviewerScope(user, assignment)
  const decision = body?.decision
  const rationale = typeof body?.rationale === 'string' ? body.rationale.trim() : ''
  const followUpStatus = body?.followUpStatus || 'none'
  if (!REVIEW_DECISIONS.has(decision) || !rationale || rationale.length > 4000
    || !FOLLOW_UP_STATUSES.has(followUpStatus)) {
    throw makeError(400, 'Select a decision and enter a rationale of up to 4,000 characters.', 'INVALID_REVIEW')
  }
  const row = checked(await supabase.from('integrity_reviews').insert({
    submission_id: submission.id,
    reviewer_id: actorId(user),
    decision,
    rationale,
    follow_up_status: followUpStatus,
  }).select('*').single(), 'The teacher review could not be saved.')
  await audit(user, 'teacher_review_recorded', submission.id, { decision, followUpStatus })
  return toReview(row)
}

const requestReview = async (user, submissionId, body) => {
  if (user?.role !== 'student') {
    throw makeError(403, 'Only students may request a review of their own submission.', 'STUDENT_REQUIRED')
  }
  const submission = await getSubmissionRow(submissionId)
  if (!submission || String(submission.student_id) !== String(actorId(user))) {
    throw makeError(404, 'The requested submission is not available.', 'INTEGRITY_NOT_FOUND')
  }
  const explanation = typeof body?.explanation === 'string' ? body.explanation.trim() : ''
  if (!explanation || explanation.length > 2000) {
    throw makeError(400, 'Explain your review request in up to 2,000 characters.', 'INVALID_REVIEW_REQUEST')
  }
  const existing = await getMaybeSingle(supabase.from('integrity_review_requests')
    .select('id')
    .eq('submission_id', submission.id)
    .eq('student_id', actorId(user))
    .eq('status', 'pending')
    .maybeSingle(), 'Existing review requests could not be checked.')
  if (existing) throw makeError(409, 'A review request is already open for this submission.', 'REVIEW_REQUEST_EXISTS')
  const row = checked(await supabase.from('integrity_review_requests').insert({
    submission_id: submission.id,
    student_id: actorId(user),
    explanation,
  }).select('*').single(), 'The review request could not be saved.')
  await audit(user, 'student_review_requested', submission.id, {})
  return toReviewRequest(row)
}

const respondToReviewRequest = async (user, requestId, body) => {
  ensureUuid(requestId, 'Review request ID')
  const request = await getMaybeSingle(supabase.from('integrity_review_requests')
    .select('*')
    .eq('id', requestId)
    .maybeSingle(), 'The review request could not be loaded.')
  if (!request) throw makeError(404, 'The review request was not found.', 'INTEGRITY_NOT_FOUND')
  const submission = await getSubmissionRow(request.submission_id)
  if (!submission) throw makeError(404, 'The review request was not found.', 'INTEGRITY_NOT_FOUND')
  const assignment = await getAssignmentRow(submission.assignment_id)
  await requireReviewerScope(user, assignment)
  if (request.status !== 'pending') {
    throw makeError(409, 'This review request has already been answered.', 'REVIEW_REQUEST_CLOSED')
  }
  const response = typeof body?.response === 'string' ? body.response.trim() : ''
  if (!response || response.length > 2000) {
    throw makeError(400, 'Enter a response of up to 2,000 characters.', 'INVALID_REVIEW_RESPONSE')
  }
  const row = checked(await supabase.from('integrity_review_requests')
    .update({
      status: 'responded',
      response,
      responded_by: actorId(user),
      responded_at: new Date().toISOString(),
    })
    .eq('id', request.id)
    .eq('status', 'pending')
    .select('*')
    .maybeSingle(), 'The review request could not be answered.')
  if (!row) throw makeError(409, 'This review request has already been answered.', 'REVIEW_REQUEST_CLOSED')
  await audit(user, 'student_review_request_answered', submission.id, {})
  return toReviewRequest(row)
}

const cleanupExpired = async () => {
  const now = new Date().toISOString()
  const findings = await supabase.from('integrity_findings').delete().lt('expires_at', now).select('id')
  checked(findings, 'Expired findings could not be deleted.')
  const references = await supabase.from('integrity_references').delete().lt('expires_at', now).select('id')
  checked(references, 'Expired approved references could not be deleted.')
  const submissions = await supabase.from('integrity_submissions').delete().lt('expires_at', now).select('id')
  checked(submissions, 'Expired submissions could not be deleted.')
  const counts = {
    findings: findings.data?.length || 0,
    references: references.data?.length || 0,
    submissions: submissions.data?.length || 0,
  }
  if (counts.findings + counts.references + counts.submissions > 0) {
    checked(await supabase.from('integrity_audit_events').insert({
      actor_id: null,
      action: 'retention_cleanup',
      target_id: null,
      metadata: counts,
    }), 'The retention cleanup event could not be recorded.')
  }
  return counts
}

module.exports = {
  listAssignments,
  createAssignment,
  addApprovedReference,
  listReviewerScopes,
  assignReviewerScope,
  removeReviewerScope,
  createSubmission,
  listSubmissions,
  getSubmission,
  addReview,
  requestReview,
  respondToReviewRequest,
  cleanupExpired,
  MAX_CONTENT_LENGTH,
  BRANCHES: [...BRANCHES],
}
