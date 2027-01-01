const bcrypt = require('bcryptjs')
const supabase = require('../config/supabase')
const { createQuestionHash } = require('../utils/questionHash')
const { sanitizeQuestionContent } = require('../utils/questionContent')
const { getFixedMarksForSubject } = require('../utils/questionMarks')
const { getEffectiveAdminRole } = require('../utils/adminRoles')
const {
  DEFAULT_SESSION_INACTIVITY_TIMEOUT_SECONDS,
  SESSION_INACTIVITY_TIMEOUT_SECONDS,
  DEFAULT_SESSION_POLICIES,
} = require('../config/auth')
const { isSuperAdminUser } = require('../utils/adminRoles')

let sessionTimeoutCache = null
const SESSION_TIMEOUT_CACHE_MS = 30 * 1000
const authSessionPolicyCache = new Map()

const getSessionInactivityTimeoutSeconds = async () => {
  if (sessionTimeoutCache && sessionTimeoutCache.expiresAt > Date.now()) {
    return sessionTimeoutCache.value
  }

  const { data, error } = await supabase
    .from('system_settings')
    .select('value')
    .eq('key', 'session_timeout')
    .maybeSingle()
  if (error) throw error

  const timeoutMinutes = Number(data?.value)
  const timeoutSeconds = Number.isSafeInteger(timeoutMinutes) && timeoutMinutes >= 1 && timeoutMinutes <= 1440
    ? timeoutMinutes * 60
    : (SESSION_INACTIVITY_TIMEOUT_SECONDS || DEFAULT_SESSION_INACTIVITY_TIMEOUT_SECONDS)
  sessionTimeoutCache = { value: timeoutSeconds, expiresAt: Date.now() + SESSION_TIMEOUT_CACHE_MS }
  return timeoutSeconds
}

const getSystemSetting = async key => {
  const { data, error } = await supabase.from('system_settings')
    .select('value')
    .eq('key', key)
    .maybeSingle()
  if (error) throw error
  return data?.value
}

const invalidateSessionTimeoutCache = () => {
  sessionTimeoutCache = null
}

const getAuthSessionPolicy = async (role) => {
  const policyRole = role === 'super_admin' ? 'super_admin' : role
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_SESSION_POLICIES, policyRole)) {
    throw new Error(`Unsupported authentication policy role: ${role}`)
  }
  const cached = authSessionPolicyCache.get(policyRole)
  if (cached && cached.expiresAt > Date.now()) return cached.value

  const { data, error } = await supabase
    .from('auth_session_policies')
    .select('role,access_token_seconds,inactivity_timeout_seconds,max_lifetime_seconds,refresh_token_rotation,persistent_login,device_session_limit,mfa_required')
    .eq('role', policyRole)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error(`Missing authentication policy for ${policyRole}; apply the auth session policies migration.`)

  const policy = { ...DEFAULT_SESSION_POLICIES[policyRole], ...data }
  authSessionPolicyCache.set(policyRole, { value: policy, expiresAt: Date.now() + SESSION_TIMEOUT_CACHE_MS })
  return policy
}

const invalidateAuthSessionPolicyCache = (role) => {
  if (role) authSessionPolicyCache.delete(role)
  else authSessionPolicyCache.clear()
}

const getAuthSessionPolicies = async () => {
  const { data, error } = await supabase
    .from('auth_session_policies')
    .select('role,access_token_seconds,inactivity_timeout_seconds,max_lifetime_seconds,refresh_token_rotation,persistent_login,device_session_limit,mfa_required')
    .order('role')
  if (error) throw error
  return data || []
}

const updateAuthSessionPolicy = async (role, updates, updatedBy) => {
  const { data, error } = await supabase
    .from('auth_session_policies')
    .update({ ...updates, updated_by: updatedBy, updated_at: new Date().toISOString() })
    .eq('role', role)
    .select('role,access_token_seconds,inactivity_timeout_seconds,max_lifetime_seconds,refresh_token_rotation,persistent_login,device_session_limit,mfa_required')
    .single()
  if (error) throw error
  authSessionPolicyCache.delete(role)
  return data
}

const updateAuthSessionPolicies = async (policies, updatedBy) => {
  const updatedAt = new Date().toISOString()
  const rows = policies.map(({ role, ...updates }) => ({
    role,
    ...updates,
    updated_by: updatedBy,
    updated_at: updatedAt,
  }))
  const { data, error } = await supabase
    .from('auth_session_policies')
    .upsert(rows, { onConflict: 'role' })
    .select('role,access_token_seconds,inactivity_timeout_seconds,max_lifetime_seconds,refresh_token_rotation,persistent_login,device_session_limit,mfa_required')
  if (error) throw error
  invalidateAuthSessionPolicyCache()
  return data || []
}

const getSessionPolicyRole = (user) => {
  if (user?.role === 'student' || user?.role === 'teacher') return 'student'
  if (user?.role !== 'admin') {
    throw new Error(`Unsupported authentication policy user role: ${user?.role}`)
  }
  return isSuperAdminUser(user) ? 'super_admin' : 'admin'
}

// Map SQL camelCase conversion helpers
const userToCamel = (row) => {
  if (!row) return null
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    guardianEmail: row.guardian_email || null,
    parentResultEmailConsent: Boolean(row.parent_result_email_consent),
    password: row.password, // internal only, stripped before client responses
    branch: row.branch,
    branchId: row.branch_id || null,
    classLevel: row.class_level || null,
    adminMfaSkippedAt: row.admin_mfa_skipped_at || null,
    batch: row.batch,
    examType: row.exam_type || null,
    role: row.role,
    adminRole: getEffectiveAdminRole({ role: row.role, email: row.email, adminRole: row.admin_role }),
    status: row.status,
    mhcetId: row.mhcet_id,
    photo: row.photo,
    approvedAt: row.approved_at,
    rejectedAt: row.rejected_at,
    rejectionReason: row.rejection_reason,
    mustResetPassword: row.must_reset_password,
    initialPasswordAvailable: Boolean(row.initial_password_ciphertext),
    mhcetPassword: row.mhcet_password,
    isLocked: Boolean(row.is_locked),
    lockedReason: row.locked_reason || null,
    lockedAt: row.locked_at || null,
    lockedBy: row.locked_by || null,
    clusterId: row.cluster_id || 'default',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const questionToCamel = (row) => {
  if (!row) return null
  return {
    _id: row.id,
    id: row.id,
    questionCode: row.question_code || null,
    classLevel: row.class_level || '',
    subject: row.subject,
    chapter: row.chapter,
    topic: row.topic,
    subTopic: row.sub_topic,
    text: row.text,
    imageUrl: row.image_url,
    imageAltText: row.image_alt_text || '',
    options: row.options || [],
    correctIndex: row.correct_index,
    solution: row.solution,
    marks: row.marks !== null && row.marks !== undefined ? Number(row.marks) : 2,
    negativeMarks: row.negative_marks !== null && row.negative_marks !== undefined ? Number(row.negative_marks) : 0,
    difficulty: row.difficulty,
    // MHT-CET classification (PDF import pipeline; '' = not classified)
    questionType: row.question_type || '',
    cetDifficulty: row.cet_difficulty || '',
    cetRelevance: row.cet_relevance || '',
    classificationConfidence:
      row.classification_confidence !== null && row.classification_confidence !== undefined
        ? Number(row.classification_confidence)
        : null,
    classificationSource: row.classification_source || '',
    sourcePdf: row.source_pdf || '',
    sourcePage: row.source_page || null,
    sourceQuestionNumber: row.source_question_number || null,
    isActive: row.is_active,
    isPreviousYear: row.is_previous_year ?? false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const sanitizeQuestion = (q) => {
  if (!q) return null
  const { solution, correctIndex, ...safeQuestion } = q
  return {
    ...safeQuestion,
    marks: Number(q.marks ?? 2),
    negativeMarks: Number(q.negativeMarks ?? 0),
  }
}

const mockTestToCamel = (row) => {
  if (!row) return null
  return {
    _id: row.id,
    id: row.id,
    title: row.title,
    subject: row.subject,
    examType: row.exam_type || null,
    branchId: row.branch_id || null,
    questions: row.questions,
    duration: row.duration,
    difficulty: row.difficulty,
    status: row.status,
    maxAttempts: row.max_attempts || 1,
    attempts: row.attempts,
    avgScore: row.avg_score ? Number(row.avg_score) : 0,
    scheduledDate: row.scheduled_date,
    createdBy: row.created_by,
    questionIds: row.question_ids || [],
    config: row.config || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const testResultToCamel = (row) => {
  if (!row) return null
  return {
    _id: row.id,
    id: row.id,
    userId: row.user_id,
    branchId: row.branch_id || null,
    mockTestId: row.mock_test_id || null,
    testName: row.test_name,
    subject: row.subject,
    score: row.score ? Number(row.score) : 0,
    totalMarks: row.total_marks ? Number(row.total_marks) : 0,
    percentile: row.percentile ? Number(row.percentile) : null,
    duration: row.duration,
    attemptedAt: row.attempted_at,
    correct: row.correct,
    incorrect: row.incorrect,
    unanswered: row.unanswered,
    totalQuestions: row.total_questions,
    subjectWiseScores: row.subject_wise_scores || [],
    answers: row.answers || {},
    questionIds: row.question_ids || [],
    questionTimeSpent: row.question_time_spent || {},
    mockTestAttemptId: row.mock_test_attempt_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

// ---------------- USER OPERATIONS ----------------
const pendingMemoryStore = new Map()
const approvedMemoryStore = new Map()

const findUserById = async (id) => {
  if (!id) return null

  try {
    const { data, error } = await supabase.from('users').select('*').eq('id', id).maybeSingle()
    if (!error && data) return userToCamel(data)
  } catch {}

  for (const u of approvedMemoryStore.values()) {
    if (u.id === id || u._id === id || u.email === id) return u
  }
  for (const u of pendingMemoryStore.values()) {
    if (u.id === id || u._id === id || u.email === id) return u
  }

  return null
}

const getUserBranchesByIds = async ids => {
  const uniqueIds = [...new Set((ids || []).map(String))]
  const users = []
  for (let index = 0; index < uniqueIds.length; index += 200) {
    const { data, error } = await supabase
      .from('users')
      .select('id,branch')
      .in('id', uniqueIds.slice(index, index + 200))
    if (error) throw error
    users.push(...(data || []))
  }
  return Object.fromEntries(users.map(user => [String(user.id), user.branch || '']))
}

const findMfaUserById = async (id) => {
  if (!id) return null
  const { data, error } = await supabase.from('users').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) return null
  return {
    ...userToCamel(data),
    totpEnabled: Boolean(data.totp_enabled),
    totpSecretEncrypted: data.totp_secret_encrypted || null,
    totpLastCounter: data.totp_last_counter,
    backupCodeHashes: data.backup_code_hashes || [],
  }
}

const findUserByEmail = async (email) => {
  if (!email) return null
  const cleanEmail = email.toLowerCase().trim()

  const { data, error } = await supabase.from('users').select('*').eq('email', cleanEmail).maybeSingle()
  if (error) throw error
  if (data) return userToCamel(data)

  if (approvedMemoryStore.has(cleanEmail)) return approvedMemoryStore.get(cleanEmail)
  if (pendingMemoryStore.has(cleanEmail)) return pendingMemoryStore.get(cleanEmail)

  return null
}

const findUserByMhcetId = async (mhcetId) => {
  if (!mhcetId) return null
  const cleanId = mhcetId.toUpperCase().trim()

  const { data, error } = await supabase.from('users').select('*').eq('mhcet_id', cleanId).maybeSingle()
  if (error) throw error
  if (data) return userToCamel(data)

  for (const user of approvedMemoryStore.values()) {
    if (user.mhcetId && user.mhcetId.toUpperCase() === cleanId) {
      return user
    }
  }

  return null
}

const findUserByAdminCode = async (adminCode) => {
  if (!adminCode) return null
  const cleanCode = String(adminCode).toUpperCase().trim()
  const { data, error } = await supabase.from('users')
    .select('*')
    .eq('admin_code', cleanCode)
    .eq('role', 'admin')
    .maybeSingle()
  if (error) throw error
  return data ? userToCamel(data) : null
}

const createUser = async (userData) => {
  const cleanEmail = userData.email?.toLowerCase().trim()
  const { data: branchRow } = await supabase
    .from('branches')
    .select('id')
    .eq('name', userData.branch)
    .eq('status', 'active')
    .maybeSingle()
  const insertPayload = {
    ...(userData.id ? { id: userData.id } : {}),
    name: userData.name,
    email: cleanEmail,
    phone: userData.phone || null,
    guardian_email: userData.guardianEmail || null,
    parent_result_email_consent: Boolean(userData.parentResultEmailConsent),
    password: userData.password || null, // expects pre-hashed password if present
    branch: userData.branch,
    branch_id: branchRow?.id || null,
    class_level: userData.classLevel || null,
    batch: Number(userData.batch),
    role: userData.role || 'student',
    status: userData.status || 'pending',
    mhcet_id: userData.mhcetId || null,
    mhcet_password: userData.mhcetPassword || null,
    photo: userData.photo || null,
    must_reset_password: userData.mustResetPassword || false,
  }

  try {
    const { data, error } = await supabase.from('users').insert(insertPayload).select().single()
    if (error) throw error
    if (data) {
      const created = userToCamel(data)
      if (created.status === 'approved') approvedMemoryStore.set(cleanEmail, created)
      else pendingMemoryStore.set(cleanEmail, created)
      return created
    }
    throw new Error('Supabase did not return the created user')
  } catch (err) {
    throw err
  }
}

const updateUser = async (id, updates) => {
  // 1. Locate existing user data
  let existingUser = await findUserById(id)

  const cleanEmail = (updates.email || existingUser?.email || '').toLowerCase().trim()

  const updatedUserObj = {
    ...existingUser,
    ...updates,
    id: existingUser?.id || id,
    _id: existingUser?.id || id,
    email: cleanEmail,
    name: updates.name !== undefined ? updates.name : existingUser?.name || '',
    phone: updates.phone !== undefined ? updates.phone : existingUser?.phone || null,
    branch: updates.branch !== undefined ? updates.branch : existingUser?.branch || 'Byculla',
    batch: updates.batch !== undefined ? Number(updates.batch) : existingUser?.batch || 2024,
    examType: updates.examType !== undefined ? updates.examType : existingUser?.examType || null,
    role: updates.role !== undefined ? updates.role : existingUser?.role || 'student',
    status: updates.status !== undefined ? updates.status : existingUser?.status || 'approved',
    mhcetId: updates.mhcetId !== undefined ? updates.mhcetId : existingUser?.mhcetId || null,
    mhcetPassword: updates.mhcetPassword !== undefined ? updates.mhcetPassword : existingUser?.mhcetPassword || null,
    photo: updates.photo !== undefined ? updates.photo : existingUser?.photo || null,
    initialPasswordAvailable: updates.initialPasswordCiphertext !== undefined
      ? Boolean(updates.initialPasswordCiphertext)
      : Boolean(existingUser?.initialPasswordAvailable),
    mustResetPassword:
      updates.mustResetPassword !== undefined ? updates.mustResetPassword : existingUser?.mustResetPassword ?? false,
    approvedAt: updates.approvedAt !== undefined ? updates.approvedAt : existingUser?.approvedAt || null,
  }

  const safeUpdatedUserObj = { ...updatedUserObj }
  delete safeUpdatedUserObj.initialPasswordCiphertext

  // Remove from pending memory store if approving
  if (pendingMemoryStore.has(cleanEmail)) {
    pendingMemoryStore.delete(cleanEmail)
  }
  for (const [k, v] of pendingMemoryStore.entries()) {
    if (v.id === id || v._id === id) pendingMemoryStore.delete(k)
  }

  if (updatedUserObj.status === 'approved') {
    approvedMemoryStore.set(cleanEmail, safeUpdatedUserObj)
    if (updatedUserObj.mhcetId) {
      approvedMemoryStore.set(updatedUserObj.mhcetId.toUpperCase(), safeUpdatedUserObj)
    }
  }

  // Persist into Supabase DB 'users' table
  try {
    const updatePayload = {
      name: updatedUserObj.name,
      email: cleanEmail,
      phone: updatedUserObj.phone || null,
      guardian_email: updatedUserObj.guardianEmail || null,
      parent_result_email_consent: Boolean(updatedUserObj.parentResultEmailConsent),
      branch: updatedUserObj.branch,
      branch_id: updates.branchId !== undefined
        ? updates.branchId
        : updates.branch !== undefined
          ? (await supabase.from('branches').select('id').eq('name', updates.branch).maybeSingle()).data?.id || null
          : existingUser?.branchId || null,
      batch: Number(updatedUserObj.batch),
      class_level: updatedUserObj.classLevel || null,
      exam_type: updatedUserObj.examType || null,
      role: updatedUserObj.role,
      status: updatedUserObj.status,
      mhcet_id: updatedUserObj.mhcetId || null,
      mhcet_password: updatedUserObj.mhcetPassword || null,
      photo: updatedUserObj.photo || null,
      approved_at: updatedUserObj.approvedAt || null,
      must_reset_password: Boolean(updatedUserObj.mustResetPassword),
      updated_at: new Date().toISOString(),
    }
    if (updates.initialPasswordCiphertext !== undefined) {
      updatePayload.initial_password_ciphertext = updates.initialPasswordCiphertext
    }
    if (updates.adminMfaSkippedAt !== undefined) {
      updatePayload.admin_mfa_skipped_at = updates.adminMfaSkippedAt
    }
    if (updates.password !== undefined) {
      updatePayload.password = updates.password // Must be hashed before calling updateUser
    }

    const { data: updatedDbData, error: updateErr } = await supabase
      .from('users')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .maybeSingle()

    if (!updateErr && updatedDbData) {
      const camel = userToCamel(updatedDbData)
      approvedMemoryStore.set(cleanEmail, camel)
      if (camel.mhcetId) approvedMemoryStore.set(camel.mhcetId.toUpperCase(), camel)
      return camel
    } else if (updateErr) {
      throw updateErr
    }

    return safeUpdatedUserObj
  } catch (err) {
    console.warn('Supabase DB sync exception in updateUser:', err.message)
    throw err
  }
}

const deleteUser = async (id) => {
  const cachedUser = [...pendingMemoryStore.values(), ...approvedMemoryStore.values()]
    .find(user => user.id === id || user._id === id || user.email === id) || null
  const { data, error } = await supabase.from('users').delete().eq('id', id).select().maybeSingle()
  if (error) throw error

  for (const [key, user] of pendingMemoryStore.entries()) {
    if (user.id === id || user._id === id || user.email === id) pendingMemoryStore.delete(key)
  }
  for (const [key, user] of approvedMemoryStore.entries()) {
    if (user.id === id || user._id === id || user.email === id) approvedMemoryStore.delete(key)
  }

  return data ? userToCamel(data) : cachedUser
}

const deleteStudentAccount = async (id) => {
  const { data, error } = await supabase.rpc('delete_student_account', { p_user_id: id })
  if (error) throw error
  if (data !== true) return false

  for (const [key, user] of pendingMemoryStore.entries()) {
    if (user.id === id || user._id === id) pendingMemoryStore.delete(key)
  }
  for (const [key, user] of approvedMemoryStore.entries()) {
    if (user.id === id || user._id === id) approvedMemoryStore.delete(key)
  }

  return true
}

const getAllUsers = async (filters = {}) => {
  let dbUsers = []
  let query = supabase.from('users').select('*').order('created_at', { ascending: false })
  if (filters.status) query = query.ilike('status', String(filters.status))
  if (filters.role) query = query.ilike('role', String(filters.role))
  if (filters.branch) query = query.eq('branch', filters.branch)
  if (filters.batch) query = query.eq('batch', filters.batch)

  const { data, error } = await query
  if (error) throw error
  if (data) dbUsers = data.map(userToCamel)

  const map = new Map()

  dbUsers.forEach((u) => {
    if (u && u.email) map.set(u.email.toLowerCase(), u)
  })

  approvedMemoryStore.forEach((u) => {
    if (!filters.status || String(u.status || '').toLowerCase() === String(filters.status).toLowerCase()) {
      if (!filters.role || String(u.role || '').toLowerCase() === String(filters.role).toLowerCase()) {
        if (!map.has(u.email.toLowerCase())) {
          map.set(u.email.toLowerCase(), u)
        }
      }
    }
  })

  pendingMemoryStore.forEach((u) => {
    if (!filters.status || String(u.status || '').toLowerCase() === String(filters.status).toLowerCase()) {
      if (!filters.role || String(u.role || '').toLowerCase() === String(filters.role).toLowerCase()) {
        if (!map.has(u.email.toLowerCase())) {
          map.set(u.email.toLowerCase(), u)
        }
      }
    }
  })

  return Array.from(map.values())
}

const getUsersPage = async ({ status, search, branch, batch, classLevel, limit = 50, offset = 0 } = {}) => {
  let query = supabase
    .from('users')
    .select('id,name,email,phone,branch,batch,class_level,role,status,mhcet_id,photo,approved_at,rejected_at,rejection_reason,created_at,updated_at', { count: 'exact' })
    .eq('role', 'student')
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1)

  if (status) query = query.eq('status', status)
  if (branch) query = query.eq('branch', branch)
  if (batch) query = query.eq('batch', batch)
  if (classLevel) query = query.eq('class_level', classLevel)
  if (search) {
    const safeSearch = String(search).replace(/[,%()*\\]/g, ' ').trim().slice(0, 100)
    if (safeSearch) {
      const pattern = `*${safeSearch}*`
      query = query.or(`name.ilike.${pattern},email.ilike.${pattern},mhcet_id.ilike.${pattern},phone.ilike.${pattern}`)
    }
  }

  const { data, error, count } = await query
  if (error) throw error
  return {
    users: (data || []).map(userToCamel),
    total: count || 0,
  }
}

const getStudentRegistrationStats = async (branch) => {
  const statuses = ['pending', 'approved', 'rejected']
  const results = await Promise.all(statuses.map(status => {
    let query = supabase
      .from('users')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'student')
      .ilike('status', status)
    if (branch) query = query.eq('branch', branch)
    return query
  }))
  const failure = results.find(result => result.error)
  if (failure) throw failure.error
  return Object.fromEntries(statuses.map((status, index) => [status, results[index].count || 0]))
}

const getApprovedStudentsForAssignment = async (branch) => {
  let query = supabase
    .from('users')
    .select('*')
    .ilike('role', 'student')
    .ilike('status', 'approved')
  if (branch) query = query.eq('branch', branch)
  const { data, error } = await query
  if (error) throw error
  return (data || []).map(userToCamel)
}

const getAdminUsersForNotifications = async (branch) => {
  const { data, error } = await supabase
    .from('users')
    .select('id,branch,admin_role')
    .eq('role', 'admin')
  if (error) throw error
  return (data || []).filter(user =>
    String(user.admin_role || '').toLowerCase() === 'super admin'
    || (branch && user.branch === branch),
  ).map(user => ({
    id: user.id,
    branch: user.branch,
    adminRole: user.admin_role,
  }))
}


// ---------------- SESSION OPERATIONS ----------------
const createSession = async (sessionData, deviceLimit) => {
  if (!sessionData?.userId) return null
  const userExists = await findUserById(sessionData.userId)
  if (!userExists) return null

  const payload = {
    session_id: sessionData.sessionId,
    user_id: sessionData.userId,
    device_id: sessionData.deviceId || null,
    platform: sessionData.platform || null,
    device_name: sessionData.deviceName || 'Unknown Device',
    browser: sessionData.browser || 'Unknown Browser',
    operating_system: sessionData.operatingSystem || 'Unknown OS',
    ip_address: sessionData.ipAddress || 'Unknown IP',
    country: sessionData.country || '',
    last_activity: sessionData.lastActivity || new Date().toISOString(),
    expires_at: sessionData.expiresAt,
    absolute_expires_at: sessionData.absoluteExpiresAt,
    persistent_login: sessionData.persistentLogin === true,
    is_current: sessionData.isCurrent !== undefined ? sessionData.isCurrent : true,
    mfa_verified: sessionData.mfaVerified === true,
  }
  let data
  let error
  if (Number.isSafeInteger(deviceLimit)) {
    if (deviceLimit < 1 || deviceLimit > 50 || !sessionData.refreshTokenHash || !sessionData.refreshTokenExpiresAt) {
      throw new Error('Atomic session creation requires a valid device limit and refresh token.')
    }
    const result = await supabase.rpc('create_auth_session_with_limit', {
      p_session: {
        ...payload,
        refresh_token_hash: sessionData.refreshTokenHash,
        refresh_token_expires_at: sessionData.refreshTokenExpiresAt,
      },
      p_device_limit: deviceLimit,
      p_now: new Date().toISOString(),
    })
    data = Array.isArray(result.data) ? result.data[0] : result.data
    error = result.error
  } else {
    const result = await supabase.from('sessions').insert(payload).select().single()
    data = result.data
    error = result.error
  }
  if (error) throw error
  return data
}

const findSessionById = async (sessionId) => {
  const { data, error } = await supabase.from('sessions').select('*').eq('session_id', sessionId).single()
  if (error || !data) return null
  return data
}

const updateSession = async (sessionId, updates) => {
  const { data, error } = await supabase.from('sessions').update(updates).eq('session_id', sessionId).select().single()
  if (error) throw error
  return data
}

const deleteSession = async (sessionId) => {
  const { data, error } = await supabase.from('sessions').delete().eq('session_id', sessionId)
  if (error) throw error
  return data
}

const deleteUserSessions = async (userId) => {
  const { data, error } = await supabase.from('sessions').delete().eq('user_id', userId)
  if (error) throw error
  return data
}

const getUserSessions = async (userId) => {
  const { data, error } = await supabase
    .from('sessions')
    .select('*')
    .eq('user_id', userId)
    .order('login_at', { ascending: false })
    .limit(100)
  if (error) throw error
  return data || []
}

const revokeOtherUserSessions = async (userId, currentSessionId, revokedAt = new Date().toISOString()) => {
  const { data: sessions, error: sessionError } = await supabase
    .from('sessions')
    .update({ revoked_at: revokedAt, expires_at: revokedAt, is_current: false })
    .eq('user_id', userId)
    .neq('session_id', currentSessionId)
    .is('revoked_at', null)
    .select('session_id')
  if (sessionError) throw sessionError

  const { error: refreshError } = await supabase
    .from('refresh_tokens')
    .update({ revoked_at: revokedAt })
    .eq('user_id', userId)
    .neq('session_id', currentSessionId)
    .is('revoked_at', null)
  if (refreshError) throw refreshError
  return sessions || []
}

const revokeUserSessions = async (userId, revokedAt = new Date().toISOString()) => {
  const { data: sessions, error: sessionError } = await supabase
    .from('sessions')
    .update({ revoked_at: revokedAt, expires_at: revokedAt, is_current: false })
    .eq('user_id', userId)
    .is('revoked_at', null)
    .select('session_id')
  if (sessionError) throw sessionError

  const { error: refreshError } = await supabase
    .from('refresh_tokens')
    .update({ revoked_at: revokedAt })
    .eq('user_id', userId)
    .is('revoked_at', null)
  if (refreshError) throw refreshError
  return sessions || []
}

const revokeUserSession = async (userId, sessionId, revokedAt = new Date().toISOString()) => {
  const { data: session, error: sessionError } = await supabase
    .from('sessions')
    .update({ revoked_at: revokedAt, expires_at: revokedAt, is_current: false })
    .eq('user_id', userId)
    .eq('session_id', sessionId)
    .is('revoked_at', null)
    .select('session_id')
    .maybeSingle()
  if (sessionError) throw sessionError
  if (!session) return false

  const { error: refreshError } = await supabase
    .from('refresh_tokens')
    .update({ revoked_at: revokedAt })
    .eq('session_id', sessionId)
    .is('revoked_at', null)
  if (refreshError) throw refreshError
  return true
}

const enforceUserSessionLimit = async (userId, limit) => {
  const now = Date.now()
  const activeSessions = (await getUserSessions(userId))
    .filter(session => !session.revoked_at && Date.parse(session.expires_at) > now)
    .sort((left, right) => Date.parse(left.last_activity || left.login_at) - Date.parse(right.last_activity || right.login_at))
  const revokeCount = Math.max(0, activeSessions.length - limit + 1)
  for (const session of activeSessions.slice(0, revokeCount)) {
    await revokeUserSession(userId, session.session_id)
  }
}

const rotateAuthRefreshToken = async (oldTokenHash, newTokenHash, now, expiresAt, tokenExpiresAt) => {
  const { data, error } = await supabase.rpc('rotate_auth_refresh_token', {
    p_old_token_hash: oldTokenHash,
    p_new_token_hash: newTokenHash,
    p_now: now,
    p_expires_at: expiresAt,
    p_token_expires_at: tokenExpiresAt,
  })
  if (error) throw error
  return data
}

const getAdminAuthLock = async (identifierHash) => {
  const { data, error } = await supabase.rpc('get_admin_auth_lock', { p_identifier_hash: identifierHash })
  if (error) throw error
  return Array.isArray(data) ? data[0] : data
}

const recordAdminAuthFailure = async (identifierHash) => {
  const { data, error } = await supabase.rpc('record_admin_auth_failure', { p_identifier_hash: identifierHash })
  if (error) throw error
  return Array.isArray(data) ? data[0] : data
}

const clearAdminAuthFailures = async (identifierHash) => {
  const { error } = await supabase.rpc('clear_admin_auth_failures', { p_identifier_hash: identifierHash })
  if (error) throw error
}

const createAdminMfaChallenge = async (challenge) => {
  const { error: cleanupError } = await supabase
    .from('admin_mfa_challenges')
    .delete()
    .lt('expires_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
  if (cleanupError) throw cleanupError

  const { data, error } = await supabase
    .from('admin_mfa_challenges')
    .insert({
      user_id: challenge.userId,
      token_hash: challenge.tokenHash,
      purpose: challenge.purpose,
      totp_secret_encrypted: challenge.totpSecretEncrypted || null,
      remember_me: challenge.rememberMe === true,
      expires_at: challenge.expiresAt,
    })
    .select('id,user_id,token_hash,purpose,totp_secret_encrypted,remember_me,expires_at,used_at')
    .single()
  if (error) throw error
  return data
}

const findAdminMfaChallenge = async (tokenHash) => {
  const { data, error } = await supabase
    .from('admin_mfa_challenges')
    .select('id,user_id,token_hash,purpose,totp_secret_encrypted,remember_me,expires_at,used_at')
    .eq('token_hash', tokenHash)
    .maybeSingle()
  if (error) throw error
  return data
}

const markAdminMfaChallengeUsed = async (tokenHash, usedAt = new Date().toISOString()) => {
  const { data, error } = await supabase
    .from('admin_mfa_challenges')
    .update({ used_at: usedAt })
    .eq('token_hash', tokenHash)
    .is('used_at', null)
    .gt('expires_at', usedAt)
    .select('id')
    .maybeSingle()
  if (error) throw error
  return Boolean(data)
}

const completeAdminTotpSetup = async ({ userId, tokenHash, counter, backupCodeHashes }) => {
  const { data, error } = await supabase.rpc('complete_admin_totp_setup', {
    p_user_id: userId,
    p_challenge_hash: tokenHash,
    p_counter: counter,
    p_backup_code_hashes: backupCodeHashes,
  })
  if (error) throw error
  return data === true
}

const consumeAdminTotpCounter = async (userId, counter) => {
  const { data, error } = await supabase.rpc('consume_admin_totp_counter', {
    p_user_id: userId,
    p_counter: counter,
  })
  if (error) throw error
  return data === true
}

const consumeAdminBackupCode = async (userId, codeHash) => {
  const { data, error } = await supabase.rpc('consume_admin_backup_code', {
    p_user_id: userId,
    p_code_hash: codeHash,
  })
  if (error) throw error
  return data === true
}

const disableUserTotp = async (userId) => {
  const { data, error } = await supabase.rpc('disable_user_totp', { p_user_id: userId })
  if (error) throw error
  return data === true
}

const getAdminAuthAttempts = async (identifierHash) => {
  const { data, error } = await supabase
    .from('admin_auth_attempts')
    .select('failure_count,window_started_at,locked_until,last_attempt_at')
    .eq('identifier_hash', identifierHash)
    .maybeSingle()
  if (error) throw error
  return data
}

const getUserLoginHistory = async (userId, limit = 30) => {
  const { data, error } = await supabase
    .from('login_history')
    .select('event,ip_address,user_agent,browser,operating_system,device_name,created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return data || []
}

// ---------------- REFRESH TOKEN OPERATIONS ----------------
const createRefreshToken = async (tokenData) => {
  if (!tokenData?.userId) return null
  const userExists = await findUserById(tokenData.userId)
  if (!userExists) return null

  const payload = {
    user_id: tokenData.userId,
    session_id: tokenData.sessionId,
    token_hash: tokenData.tokenHash,
    device_name: tokenData.deviceName || 'Unknown Device',
    browser: tokenData.browser || 'Unknown Browser',
    operating_system: tokenData.operatingSystem || 'Unknown OS',
    ip_address: tokenData.ipAddress || 'Unknown IP',
    country: tokenData.country || '',
    expires_at: tokenData.expiresAt,
  }
  const { data, error } = await supabase.from('refresh_tokens').insert(payload).select().single()
  if (error) throw error
  return data
}

const findRefreshTokenByHash = async (tokenHash) => {
  const { data, error } = await supabase.from('refresh_tokens').select('*').eq('token_hash', tokenHash).single()
  if (error || !data) return null
  return data
}

const updateRefreshToken = async (id, updates) => {
  const { data, error } = await supabase.from('refresh_tokens').update(updates).eq('id', id).select().single()
  if (error) throw error
  return data
}

const revokeUserRefreshTokens = async (userId) => {
  const { data, error } = await supabase
    .from('refresh_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .eq('user_id', userId)
  if (error) throw error
  return data
}

// ---------------- LOGIN HISTORY OPERATIONS ----------------
const createLoginHistory = async (historyData) => {
  if (historyData?.userId) {
    const userExists = await findUserById(historyData.userId)
    if (!userExists) return null
  }

  const payload = {
    user_id: historyData.userId,
    session_id: historyData.sessionId || '',
    event: historyData.event,
    ip_address: historyData.ipAddress || '',
    user_agent: historyData.userAgent || '',
    browser: historyData.browser || '',
    operating_system: historyData.operatingSystem || '',
    device_name: historyData.deviceName || '',
    country: historyData.country || '',
    metadata: historyData.metadata || {},
  }
  const { data, error } = await supabase.from('login_history').insert(payload).select().single()
  if (error) console.error('Failed to log login history:', error.message)
  return data
}

// ---------------- QUESTION OPERATIONS ----------------
const getQuestions = async (filters = {}, { isAdmin = false } = {}) => {
  const publicFields = [
    'id','question_code','class_level','subject','chapter','topic','sub_topic','text',
    'image_url','image_alt_text','options','marks','negative_marks','difficulty',
    'question_type','cet_difficulty','cet_relevance','classification_confidence',
    'classification_source','source_pdf','source_page','source_question_number',
    'is_active','is_previous_year','created_at','updated_at',
  ].join(',')
  const adminFields = `${publicFields},correct_index,solution`
  let query = supabase
    .from('questions')
    .select(isAdmin ? adminFields : publicFields)
    .order('created_at', { ascending: false })
  if (filters.subject) query = query.eq('subject', filters.subject)
  if (filters.topic) query = query.eq('topic', filters.topic)
  if (filters.difficulty) query = query.eq('difficulty', filters.difficulty)
  if (filters.isActive !== undefined) query = query.eq('is_active', filters.isActive)
  if (Array.isArray(filters.ids) && filters.ids.length) {
    const identifiers = filters.ids.map(String)
    const uuids = identifiers.filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    const questionCodes = identifiers
      .filter((id) => /^CET-[A-Z0-9]{2,8}-[A-Z0-9]{2,10}-\d{6}$/i.test(id))
      .map((id) => id.toUpperCase())
    const conditions = []
    if (uuids.length) conditions.push(`id.in.(${uuids.join(',')})`)
    if (questionCodes.length) conditions.push(`question_code.in.(${questionCodes.join(',')})`)
    if (!conditions.length) return []
    query = query.or(conditions.join(','))
  }
  if (Number.isInteger(filters.limit) && filters.limit > 0) {
    const page = Number.isInteger(filters.page) && filters.page > 0 ? filters.page : 1
    const limit = Math.min(filters.limit, 500)
    query = query.range((page - 1) * limit, page * limit - 1)
  }

  const { data, error } = await query
  if (error) throw error
  const rawList = (data || []).map(questionToCamel).map(question => {
    const marks = getFixedMarksForSubject(question.subject)
    return marks === undefined ? question : { ...question, marks }
  })
  if (isAdmin) {
    return rawList
  }
  return rawList.map(sanitizeQuestion)
}

const getQuestionById = async (id, { isAdmin = false } = {}) => {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))
  const column = isUuid ? 'id' : 'question_code'
  if (!isUuid && !/^CET-[A-Z0-9]{2,8}-[A-Z0-9]{2,10}-\d{6}$/i.test(String(id))) return null
  const lookupId = isUuid ? id : String(id).toUpperCase()
  const fields = isAdmin
    ? 'id,question_code,class_level,subject,chapter,topic,sub_topic,text,image_url,image_alt_text,options,correct_index,solution,marks,negative_marks,difficulty,question_type,cet_difficulty,cet_relevance,classification_confidence,classification_source,source_pdf,source_page,source_question_number,is_active,is_previous_year,created_at,updated_at'
    : 'id,question_code,class_level,subject,chapter,topic,sub_topic,text,image_url,image_alt_text,options,marks,negative_marks,difficulty,question_type,cet_difficulty,cet_relevance,classification_confidence,classification_source,source_pdf,source_page,source_question_number,is_active,is_previous_year,created_at,updated_at'
  const { data, error } = await supabase.from('questions').select(fields).eq(column, lookupId).single()
  if (error || !data) return null
  const q = questionToCamel(data)
  const marks = getFixedMarksForSubject(q.subject)
  const normalizedQuestion = marks === undefined ? q : { ...q, marks }
  return isAdmin ? normalizedQuestion : sanitizeQuestion(normalizedQuestion)
}

const createQuestion = async (qData, { includeClassificationMetadata = true } = {}) => {
  const payload = {
    class_level: qData.classLevel || '',
    subject: qData.subject,
    chapter: qData.chapter || '',
    topic: qData.topic || qData.chapter || 'General',
    sub_topic: qData.subTopic || '',
    text: sanitizeQuestionContent(qData.text),
    image_url: qData.imageUrl || '',
    image_alt_text: String(qData.imageAltText || '').trim().slice(0, 500),
    options: (qData.options || []).map(sanitizeQuestionContent),
    correct_index: Number(qData.correctIndex),
    solution: sanitizeQuestionContent(qData.solution),
    marks: getFixedMarksForSubject(qData.subject) ?? (qData.marks !== undefined ? Number(qData.marks) : 2),
    negative_marks: qData.negativeMarks !== undefined ? Number(qData.negativeMarks) : 0.5,
    difficulty: qData.difficulty || 'Medium',
    is_active: qData.isActive !== undefined ? qData.isActive : true,
    is_previous_year: qData.isPreviousYear === true,
    normalized_question_hash: createQuestionHash(qData),
  }
  if (qData.generationJobId) payload.generation_job_id = qData.generationJobId
  if (includeClassificationMetadata) {
    Object.assign(payload, {
      question_type: qData.questionType || '',
      cet_difficulty: qData.cetDifficulty || '',
      cet_relevance: qData.cetRelevance || '',
      classification_confidence: qData.classificationConfidence ?? null,
      classification_source: qData.classificationSource || '',
      source_pdf: qData.sourcePdf || '',
      source_page: qData.sourcePage ?? null,
      source_question_number: qData.sourceQuestionNumber ?? null,
    })
  }
  const { data, error } = await supabase.from('questions').insert(payload).select().single()
  if (error) throw error
  const question = questionToCamel(data)
  const marks = getFixedMarksForSubject(question.subject)
  return marks === undefined ? question : { ...question, marks }
}

const updateQuestion = async (id, updates) => {
  const payload = {}
  const identityFields = ['subject', 'chapter', 'topic', 'subTopic', 'text', 'imageUrl', 'options', 'correctIndex', 'solution']
  const identityChanged = identityFields.some((field) => updates[field] !== undefined)
  let subjectForMarks = updates.subject
  let currentQuestion
  if (identityChanged) {
    const { data, error } = await supabase
      .from('questions')
      .select('subject, chapter, topic, sub_topic, text, image_url, options, solution, correct_index')
      .eq('id', id)
      .single()
    if (error) throw error
    currentQuestion = {
      subject: data.subject,
      chapter: data.chapter,
      topic: data.topic,
      subTopic: data.sub_topic,
      text: data.text,
      imageUrl: data.image_url,
      options: data.options,
      solution: data.solution,
      correctIndex: data.correct_index,
    }
    identityFields.forEach((field) => {
      if (updates[field] !== undefined) currentQuestion[field] = updates[field]
    })
    currentQuestion.text = sanitizeQuestionContent(currentQuestion.text)
    currentQuestion.options = (currentQuestion.options || []).map(sanitizeQuestionContent)
    currentQuestion.solution = sanitizeQuestionContent(currentQuestion.solution)
    payload.normalized_question_hash = createQuestionHash(currentQuestion)
    subjectForMarks = currentQuestion.subject
  } else if (updates.marks !== undefined && subjectForMarks === undefined) {
    const { data, error } = await supabase.from('questions').select('subject').eq('id', id).single()
    if (error) throw error
    subjectForMarks = data.subject
  }
  if (updates.classLevel !== undefined) payload.class_level = updates.classLevel
  if (updates.subject !== undefined) payload.subject = updates.subject
  if (updates.chapter !== undefined) payload.chapter = updates.chapter
  if (updates.topic !== undefined) payload.topic = updates.topic
  if (updates.subTopic !== undefined) payload.sub_topic = updates.subTopic
  if (updates.text !== undefined) payload.text = sanitizeQuestionContent(updates.text)
  if (updates.imageUrl !== undefined) payload.image_url = updates.imageUrl
  if (updates.imageAltText !== undefined) payload.image_alt_text = String(updates.imageAltText).trim().slice(0, 500)
  if (updates.options !== undefined) payload.options = updates.options.map(sanitizeQuestionContent)
  if (updates.correctIndex !== undefined) payload.correct_index = Number(updates.correctIndex)
  if (updates.solution !== undefined) payload.solution = sanitizeQuestionContent(updates.solution)
  const fixedMarks = getFixedMarksForSubject(subjectForMarks)
  if (fixedMarks !== undefined) payload.marks = fixedMarks
  else if (updates.marks !== undefined) payload.marks = Number(updates.marks)
  if (updates.negativeMarks !== undefined) payload.negative_marks = Number(updates.negativeMarks)
  if (updates.difficulty !== undefined) payload.difficulty = updates.difficulty
  if (updates.questionType !== undefined) payload.question_type = updates.questionType
  if (updates.cetDifficulty !== undefined) payload.cet_difficulty = updates.cetDifficulty
  if (updates.cetRelevance !== undefined) payload.cet_relevance = updates.cetRelevance
  if (updates.classificationConfidence !== undefined) payload.classification_confidence = updates.classificationConfidence
  if (updates.classificationSource !== undefined) payload.classification_source = updates.classificationSource
  if (updates.sourcePdf !== undefined) payload.source_pdf = updates.sourcePdf
  if (updates.sourcePage !== undefined) payload.source_page = updates.sourcePage
  if (updates.sourceQuestionNumber !== undefined) payload.source_question_number = updates.sourceQuestionNumber
  if (updates.isActive !== undefined) payload.is_active = updates.isActive
  if (updates.isPreviousYear !== undefined) payload.is_previous_year = updates.isPreviousYear
  payload.updated_at = new Date().toISOString()

  const { data, error } = await supabase.from('questions').update(payload).eq('id', id).select().single()
  if (error) throw error
  const question = questionToCamel(data)
  const marks = getFixedMarksForSubject(question.subject)
  return marks === undefined ? question : { ...question, marks }
}

const deleteQuestion = async (id) => {
  const { data, error } = await supabase.from('questions').delete().eq('id', id).select().single()
  if (error) throw error
  return questionToCamel(data)
}

/**
 * Lightweight id+text list used by import duplicate detection.
 * Only fetches the columns needed for fingerprinting.
 */
const getQuestionFingerprints = async (filters = {}) => {
  let query = supabase.from('questions').select('id, text')
    .order('created_at', { ascending: false })
    .limit(Math.min(20000, Math.max(1, Number(filters.limit) || 20000)))
  if (filters.subject) query = query.eq('subject', filters.subject)
  if (Array.isArray(filters.topics) && filters.topics.length) query = query.in('topic', filters.topics)
  const { data, error } = await query
  if (error) throw error
  return (data || []).map((row) => ({ id: row.id, text: row.text || '' }))
}

// ---------------- MOCK TEST OPERATIONS ----------------
const getMockTests = async (filters = {}) => {
  let query = supabase.from('mock_tests').select('*').order('created_at', { ascending: false })
  if (filters.subject) query = query.eq('subject', filters.subject)
  if (filters.status) query = query.eq('status', filters.status)
  if (filters.difficulty) query = query.eq('difficulty', filters.difficulty)
  if (filters.branch) {
    const { data: branchRow } = await supabase
      .from('branches')
      .select('id')
      .eq('name', filters.branch)
      .maybeSingle()
    if (branchRow?.id) query = query.eq('branch_id', branchRow.id)
  }

  const { data, error } = await query
  if (error) throw error
  return (data || []).map(mockTestToCamel)
}

const getMockTestById = async (id) => {
  const { data, error } = await supabase.from('mock_tests').select('*').eq('id', id).single()
  if (error || !data) return null
  return mockTestToCamel(data)
}

const getActiveMockTestByTitle = async (title) => {
  const { data, error } = await supabase
    .from('mock_tests')
    .select('*')
    .eq('title', title)
    .eq('status', 'active')
    .limit(2)
  if (error) throw error
  if (data?.length > 1) {
    const ambiguous = new Error('A mock test ID is required for tests with duplicate active titles.')
    ambiguous.code = 'MOCK_TEST_ID_REQUIRED'
    throw ambiguous
  }
  return data?.length ? mockTestToCamel(data[0]) : null
}

const createMockTest = async (testData) => {
  let branchId = testData.branchId || null
  if (!branchId && testData.branch) {
    const { data: branchRow } = await supabase
      .from('branches')
      .select('id')
      .eq('name', testData.branch)
      .maybeSingle()
    branchId = branchRow?.id || null
  }
  const payload = {
    title: testData.title,
    subject: testData.subject,
    exam_type: testData.examType || null,
    questions: Number(testData.questions),
    duration: Number(testData.duration),
    difficulty: testData.difficulty,
    status: testData.status || 'draft',
    max_attempts: Number(testData.maxAttempts) || 1,
    attempts: testData.attempts || 0,
    avg_score: testData.avgScore || 0,
    scheduled_date: testData.scheduledDate || null,
    created_by: testData.createdBy || null,
    question_ids: testData.questionIds || [],
    config: testData.config || {},
    branch_id: branchId,
  }
  const { data, error } = await supabase.from('mock_tests').insert(payload).select().single()
  if (error) throw error
  return mockTestToCamel(data)
}

const updateMockTest = async (id, updates) => {
  const payload = {}
  if (updates.title !== undefined) payload.title = updates.title
  if (updates.subject !== undefined) payload.subject = updates.subject
  if (updates.examType !== undefined) payload.exam_type = updates.examType || null
  if (updates.questions !== undefined) payload.questions = Number(updates.questions)
  if (updates.duration !== undefined) payload.duration = Number(updates.duration)
  if (updates.difficulty !== undefined) payload.difficulty = updates.difficulty
  if (updates.status !== undefined) payload.status = updates.status
  if (updates.maxAttempts !== undefined) payload.max_attempts = Number(updates.maxAttempts)
  if (updates.attempts !== undefined) payload.attempts = Number(updates.attempts)
  if (updates.avgScore !== undefined) payload.avg_score = Number(updates.avgScore)
  if (updates.scheduledDate !== undefined) payload.scheduled_date = updates.scheduledDate
  if (updates.createdBy !== undefined) payload.created_by = updates.createdBy
  if (updates.questionIds !== undefined) payload.question_ids = updates.questionIds
  if (updates.config !== undefined) payload.config = updates.config
  payload.updated_at = new Date().toISOString()

  const { data, error } = await supabase.from('mock_tests').update(payload).eq('id', id).select().single()
  if (error) throw error
  return mockTestToCamel(data)
}

const deleteMockTest = async (id) => {
  const { data, error } = await supabase.rpc('delete_mock_test_and_results', {
    p_mock_test_id: id,
  })
  if (error) throw error
  return data
}

// ---------------- MOCK TEST ASSIGNMENTS & ATTEMPTS ----------------
const assignmentToCamel = (row) => {
  if (!row) return row
  const startTime = Date.parse(row.starts_at)
  const endTime = Date.parse(row.ends_at)
  const schedulingStatus = row.scheduling_status || (row.status !== 'active'
    ? 'cancelled'
    : row.visibility === 'draft'
      ? 'draft'
      : endTime <= Date.now()
        ? 'expired'
        : startTime <= Date.now()
          ? 'active'
          : 'scheduled')

  return {
    _id: row.id,
    mockTestId: row.mock_test_id,
    branchId: row.branch_id || null,
    mockTestName: row.mock_test_name,
    assignedTo: row.assigned_to,
    studentIds: row.student_ids || [],
    batchId: row.batch_id,
    branch: row.branch,
    examType: row.exam_type,
    startDateTime: row.starts_at,
    endDateTime: row.ends_at,
    timeZone: row.time_zone || 'Asia/Kolkata',
    schedulingStatus,
    activatedAt: row.activated_at || null,
    expiredAt: row.expired_at || null,
    duration: row.duration,
    attemptLimit: row.attempt_limit,
    maxViolations: row.max_violations ?? 3,
    visibility: row.visibility,
    resultVisibility: row.result_visibility,
    randomizeQuestions: row.randomize_questions,
    randomizeOptions: row.randomize_options,
    allowBackNavigation: row.allow_back_navigation,
    allowResume: row.allow_resume,
    status: row.status,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const attemptToCamel = (row) => row && ({
  _id: row.id,
  assignmentId: row.assignment_id,
  mockTestId: row.mock_test_id,
  studentId: row.student_id,
  branchId: row.branch_id || null,
  startedAt: row.started_at,
  submittedAt: row.submitted_at,
  status: row.status,
  attemptNumber: row.attempt_number,
  score: row.score === null ? null : Number(row.score),
  totalMarks: Number(row.total_marks),
  answers: row.answers || {},
  timeSpent: row.time_spent || 0,
  questionTimeSpent: row.question_time_spent || {},
  questionIds: row.question_ids || [],
  optionOrders: row.option_orders || {},
  resultId: row.result_id,
  autoSubmittedForPolicy: row.auto_submitted_for_policy === true,
  outsideExamSeconds: row.outside_exam_seconds || 0,
})

const createMockTestAssignment = async (data) => {
  let branchId = null
  if (data.branch) {
    const { data: branchRow } = await supabase
      .from('branches')
      .select('id')
      .eq('name', data.branch)
      .maybeSingle()
    branchId = branchRow?.id || null
  } else if (data.mockTestId) {
    const { data: testRow } = await supabase
      .from('mock_tests')
      .select('branch_id')
      .eq('id', data.mockTestId)
      .maybeSingle()
    branchId = testRow?.branch_id || null
  }
  const payload = {
    mock_test_id: data.mockTestId,
    mock_test_name: data.mockTestName,
    assigned_to: data.assignedTo,
    student_ids: data.studentIds,
    batch_id: data.batchId || null,
    branch: data.branch || null,
    branch_id: branchId,
    exam_type: data.examType || null,
    starts_at: data.startDateTime,
    ends_at: data.endDateTime,
    duration: Number(data.duration),
    attempt_limit: data.attemptLimit,
    max_violations: data.maxViolations,
    visibility: data.visibility,
    result_visibility: data.resultVisibility,
    randomize_questions: Boolean(data.randomizeQuestions),
    randomize_options: Boolean(data.randomizeOptions),
    allow_back_navigation: Boolean(data.allowBackNavigation),
    allow_resume: Boolean(data.allowResume),
    created_by: data.createdBy,
  }
  const { data: response, error } = await supabase.rpc('create_mock_test_assignment', {
    p_assignment: payload,
    p_allow_duplicate: data.allowDuplicateAssignment === true,
  })
  if (error) throw error
  const row = Array.isArray(response) ? response[0] : response
  if (!row) return null
  if (branchId) {
    const { data: branchedRow, error: branchError } = await supabase
      .from('mock_test_assignments')
      .update({ branch_id: branchId })
      .eq('id', row.id)
      .select()
      .single()
    if (!branchError && branchedRow) row.branch_id = branchId
  }
  if (data.timeZone) {
    const { data: updated, error: updateError } = await supabase
      .from('mock_test_assignments')
      .update({ time_zone: data.timeZone })
      .eq('id', row.id)
      .select()
      .single()
    if (updateError) throw updateError
    return assignmentToCamel(updated)
  }
  return assignmentToCamel(row)
}

const getMockTestAssignments = async () => {
  const { data, error } = await supabase.from('mock_test_assignments').select('*').order('created_at', { ascending: false })
  if (error) throw error
  return (data || []).map(assignmentToCamel)
}

const getMockTestAssignmentsToProcess = async () => {
  const { data, error } = await supabase
    .from('mock_test_assignments')
    .select('*')
    .eq('status', 'active')
    .neq('visibility', 'draft')
    .in('scheduling_status', ['scheduled', 'active', 'expired'])
    .order('starts_at', { ascending: true })
  if (error) throw error
  return (data || []).map(assignmentToCamel)
}

const activateDueScheduledMockTests = async (now = new Date()) => {
  const { data, error } = await supabase
    .from('mock_tests')
    .update({ status: 'active', updated_at: now.toISOString() })
    .eq('status', 'scheduled')
    .lte('scheduled_date', now.toISOString())
    .select('id, title, scheduled_date')
  if (error) throw error
  return data || []
}

const activateScheduledMockTest = async (id, now = new Date()) => {
  const { data, error } = await supabase
    .from('mock_tests')
    .update({ status: 'active', updated_at: now.toISOString() })
    .eq('id', id)
    .eq('status', 'scheduled')
    .lte('scheduled_date', now.toISOString())
    .select('id, title, scheduled_date')
    .maybeSingle()
  if (error) throw error
  return data || null
}

const transitionMockTestAssignment = async (id, expectedStatus, updates, expectedWindow) => {
  const payload = { updated_at: new Date().toISOString() }
  const mapping = {
    visibility: 'visibility',
    schedulingStatus: 'scheduling_status',
    activatedAt: 'activated_at',
    expiredAt: 'expired_at',
  }
  for (const [key, column] of Object.entries(mapping)) {
    if (updates[key] !== undefined) payload[column] = updates[key]
  }
  let query = supabase
    .from('mock_test_assignments')
    .update(payload)
    .eq('id', id)
    .eq('scheduling_status', expectedStatus)
    .eq('status', 'active')
  if (expectedWindow) {
    query = query
      .eq('starts_at', expectedWindow.startDateTime)
      .eq('ends_at', expectedWindow.endDateTime)
  }
  const { data, error } = await query
    .select()
    .maybeSingle()
  if (error) throw error
  return assignmentToCamel(data)
}

const getExpiredMockTestAttemptsNeedingEvaluation = async () => {
  const { data, error } = await supabase
    .from('mock_test_attempts')
    .select('id,assignment_id,mock_test_id,student_id,attempt_number,total_marks,question_ids,option_orders,answers,time_spent,status,score,result_id,started_at,submitted_at,updated_at')
    .eq('status', 'expired')
    .is('result_id', null)
    .order('submitted_at', { ascending: true })
    .limit(100)
  if (error) throw error
  return (data || []).map(attemptToCamel)
}

const getSubmittedMockTestAttemptsNeedingEvaluation = async () => {
  const { data, error } = await supabase
    .from('mock_test_attempts')
    .select('id,assignment_id,mock_test_id,student_id,attempt_number,total_marks,question_ids,option_orders,answers,time_spent,status,score,result_id,started_at,submitted_at,updated_at')
    .eq('status', 'submitted')
    .is('result_id', null)
    .order('submitted_at', { ascending: true })
    .limit(100)
  if (error) throw error
  return (data || []).map(attemptToCamel)
}

const claimExpiredMockTestAttempt = async (attemptId, workerId) => {
  const { data, error } = await supabase.rpc('claim_expired_mock_test_attempt', {
    p_attempt_id: attemptId,
    p_worker_id: workerId,
    p_lease_seconds: 300,
  })
  if (error) throw error
  const row = Array.isArray(data) ? data[0] : data
  return row ? attemptToCamel(row) : null
}

const getMockTestAssignmentById = async (id) => {
  const { data, error } = await supabase.from('mock_test_assignments').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return assignmentToCamel(data)
}

const updateMockTestAssignment = async (id, updates, expectedSchedule) => {
  const payload = { updated_at: new Date().toISOString() }
  const mapping = {
    studentIds: 'student_ids',
    assignedTo: 'assigned_to',
    batchId: 'batch_id',
    branch: 'branch',
    examType: 'exam_type',
    startDateTime: 'starts_at',
    endDateTime: 'ends_at',
    timeZone: 'time_zone',
    schedulingStatus: 'scheduling_status',
    activatedAt: 'activated_at',
    expiredAt: 'expired_at',
    attemptLimit: 'attempt_limit',
    maxViolations: 'max_violations',
    visibility: 'visibility',
    resultVisibility: 'result_visibility',
    randomizeQuestions: 'randomize_questions',
    randomizeOptions: 'randomize_options',
    allowBackNavigation: 'allow_back_navigation',
    allowResume: 'allow_resume',
    status: 'status',
  }
  for (const [key, column] of Object.entries(mapping)) {
    if (updates[key] !== undefined) payload[column] = updates[key]
  }
  let query = supabase.from('mock_test_assignments').update(payload).eq('id', id)
  if (expectedSchedule) {
    query = query
      .eq('scheduling_status', expectedSchedule.schedulingStatus)
      .eq('starts_at', expectedSchedule.startDateTime)
      .eq('ends_at', expectedSchedule.endDateTime)
  }
  const { data, error } = await query.select().maybeSingle()
  if (error) throw error
  return assignmentToCamel(data)
}

const getMockTestAttempts = async (assignmentId, studentId, { limit = 500 } = {}) => {
  let query = supabase.from('mock_test_attempts').select('*').eq('assignment_id', assignmentId).order('started_at', { ascending: false })
  if (studentId) query = query.eq('student_id', studentId)
  query = query.limit(Math.min(Math.max(Number(limit) || 500, 1), 1000))
  const { data, error } = await query
  if (error) throw error
  return (data || []).map(attemptToCamel)
}

const createMockTestFullscreenExitEvent = async event => {
  const { data, error } = await supabase
    .from('mock_test_fullscreen_events')
    .insert({
      attempt_id: event.attemptId,
      assignment_id: event.assignmentId,
      student_id: event.studentId,
      student_name: event.studentName,
      exam_name: event.examName,
      branch: event.branch,
      reason: event.reason,
    })
    .select('id,attempt_id,assignment_id,student_id,student_name,exam_name,branch,reason,created_at')
    .single()
  if (error) throw error
  return {
    id: data.id,
    attemptId: data.attempt_id,
    assignmentId: data.assignment_id,
    studentId: data.student_id,
    studentName: data.student_name,
    examName: data.exam_name,
    branch: data.branch,
    reason: data.reason,
    occurredAt: data.created_at,
  }
}

const getMockTestFullscreenExitEvents = async (after, branch, limit = 100) => {
  let query = supabase
    .from('mock_test_fullscreen_events')
    .select('id,event_id,attempt_id,assignment_id,student_id,student_name,exam_name,branch,reason,violation_number,outside_seconds,exam_status,auto_submitted,occurred_at,created_at')
    .gt('created_at', after)
    .order('created_at', { ascending: true })
    .limit(Math.min(Math.max(Number(limit) || 100, 1), 500))
  if (branch) query = query.eq('branch', branch)
  const { data, error } = await query
  if (error) throw error
  const eventRows = data || []
  const attemptIds = [...new Set(eventRows.map(row => row.attempt_id).filter(Boolean))]
  let attemptsById = new Map()
  if (attemptIds.length) {
    const { data: attempts, error: attemptsError } = await supabase
      .from('mock_test_attempts')
      .select('id,status,outside_exam_seconds,auto_submitted_for_policy')
      .in('id', attemptIds)
    if (attemptsError) throw attemptsError
    attemptsById = new Map((attempts || []).map(attempt => [attempt.id, attempt]))
  }
  return eventRows.map(row => {
    const attempt = attemptsById.get(row.attempt_id)
    return {
      id: row.id,
      attemptId: row.attempt_id,
      assignmentId: row.assignment_id,
      studentId: row.student_id,
      studentName: row.student_name,
      examName: row.exam_name,
      branch: row.branch,
      reason: row.reason,
      violationNumber: row.violation_number,
      outsideSeconds: row.outside_seconds || 0,
      examStatus: attempt?.status || row.exam_status || 'in_progress',
      outsideExamSeconds: attempt?.outside_exam_seconds || 0,
      autoSubmitted: attempt?.auto_submitted_for_policy === true || row.auto_submitted === true,
      occurredAt: row.occurred_at || row.created_at,
      receivedAt: row.created_at,
    }
  })
}

const recordMockTestIntegrityEvent = async event => {
  const { data, error } = await supabase.rpc('record_mock_test_integrity_event', {
    p_event_id: event.eventId,
    p_attempt_id: event.attemptId,
    p_student_id: event.studentId,
    p_reason: event.reason,
    p_occurred_at: event.occurredAt,
    p_answers: event.answers ?? null,
    p_student_name: event.studentName,
    p_exam_name: event.examName,
    p_branch: event.branch,
  })
  if (error) throw error
  const row = data?.event
  if (!row) throw new Error('The database did not return the recorded exam integrity event.')
  return {
    event: {
      id: row.id,
      eventId: row.event_id,
      attemptId: row.attempt_id,
      assignmentId: row.assignment_id,
      studentId: row.student_id,
      studentName: row.student_name,
      examName: row.exam_name,
      branch: row.branch,
      reason: row.reason,
      violationNumber: row.violation_number,
      outsideSeconds: row.outside_seconds || 0,
      examStatus: row.exam_status,
      autoSubmitted: row.auto_submitted === true,
      occurredAt: row.occurred_at || row.created_at,
      receivedAt: row.created_at,
    },
    violationCount: Number(data.violationCount) || 0,
    maxViolations: Number(data.maxViolations) || 3,
    autoSubmitted: data.autoSubmitted === true,
    outsideExamSeconds: Number(data.outsideExamSeconds) || 0,
  }
}

const getTeacherExamReportSource = async (assignmentId, { summaryOnly = false } = {}) => {
  const assignment = await getMockTestAssignmentById(assignmentId)
  if (!assignment) return null

  const attemptRows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('mock_test_attempts')
      .select(summaryOnly
        ? 'id,student_id,result_id,status,attempt_number,started_at,submitted_at'
        : '*')
      .eq('assignment_id', assignmentId)
      .order('started_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + 999)
    if (error) throw error
    attemptRows.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  const attempts = attemptRows.map(attemptToCamel)
  const studentIds = [...new Set(assignment.studentIds.map(String))]
  const resultIds = [...new Set(attempts.map(attempt => attempt.resultId).filter(Boolean).map(String))]
  const students = []
  const results = []

  if (!summaryOnly) {
    for (let index = 0; index < studentIds.length; index += 200) {
      const { data, error } = await supabase
        .from('users')
        .select('id,name,mhcet_id')
        .in('id', studentIds.slice(index, index + 200))
      if (error) throw error
      students.push(...(data || []).map(row => ({
        id: row.id,
        name: row.name,
        mhcetId: row.mhcet_id,
      })))
    }
  }

  for (let index = 0; index < resultIds.length; index += 200) {
    const { data, error } = await supabase
      .from('test_results')
      .select(summaryOnly
        ? 'id,user_id,mock_test_attempt_id,score,total_marks,attempted_at,correct,incorrect,unanswered,total_questions'
        : 'id,user_id,mock_test_attempt_id,score,total_marks,attempted_at,correct,incorrect,unanswered,total_questions,subject_wise_scores,answers,question_time_spent')
      .in('id', resultIds.slice(index, index + 200))
    if (error) throw error
    results.push(...(data || []).map(testResultToCamel))
  }

  return { assignment, attempts, students, results }
}

const getStandaloneMockTestReportSource = async (mockTestId, { summaryOnly = false } = {}) => {
  const test = await getMockTestById(mockTestId)
  if (!test) return null

  const resultRows = []
  const resultFields = summaryOnly
    ? 'id,user_id,mock_test_id,score,total_marks,attempted_at,correct,incorrect,unanswered,total_questions'
    : 'id,user_id,mock_test_id,score,total_marks,attempted_at,correct,incorrect,unanswered,total_questions,subject_wise_scores,answers,question_ids,question_time_spent'
  const loadRows = async query => {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await query()
        .order('attempted_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + 999)
      if (error) throw error
      resultRows.push(...(data || []))
      if (!data || data.length < 1000) break
    }
  }
  await loadRows(() => supabase.from('test_results').select(resultFields).eq('mock_test_id', mockTestId))
  await loadRows(() => supabase.from('test_results').select(resultFields)
    .is('mock_test_id', null).eq('test_name', test.title))

  const results = resultRows.map(testResultToCamel).filter(result => result.userId)
  const studentIds = [...new Set(results.map(result => String(result.userId)))]
  const students = []
  if (!summaryOnly) {
    for (let index = 0; index < studentIds.length; index += 200) {
      const { data, error } = await supabase
        .from('users')
        .select('id,name,mhcet_id')
        .in('id', studentIds.slice(index, index + 200))
      if (error) throw error
      students.push(...(data || []).map(row => ({
        id: row.id,
        name: row.name,
        mhcetId: row.mhcet_id,
      })))
    }
  }

  const attemptNumbers = new Map()
  const attempts = results.map(result => {
    const studentId = String(result.userId)
    const attemptNumber = (attemptNumbers.get(studentId) || 0) + 1
    attemptNumbers.set(studentId, attemptNumber)
    return {
      _id: String(result._id),
      studentId,
      resultId: String(result._id),
      attemptNumber,
      status: 'submitted',
      submittedAt: result.attemptedAt,
      startedAt: result.attemptedAt,
    }
  })

  return {
    test,
    attempts,
    students,
    results: results.map(result => ({ ...result, mockTestAttemptId: String(result._id) })),
  }
}

const getExamReportResultsPage = async ({
  mockTestId,
  testName,
  assignmentId,
  branch,
  search,
  minScore,
  maxScore,
  fromDate,
  toDate,
  sort = 'latest',
  page = 1,
  pageSize = 25,
} = {}) => {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1
  const safePageSize = Number.isInteger(pageSize) ? Math.min(Math.max(pageSize, 1), 100) : 25
  const safeTestId = String(mockTestId || '').replace(/[^0-9a-f-]/gi, '')
  if (!assignmentId && (!safeTestId || !testName)) {
    throw new Error('A valid mock test is required to load examination results.')
  }
  const buildQuery = (fields, options) => {
    let query = supabase.from('test_results').select(fields, options)
    if (assignmentId) {
      query = query
        .eq('mock_test_attempts.assignment_id', assignmentId)
        .not('mock_test_attempts.result_id', 'is', null)
    } else {
      query = query
        .eq('test_name', testName)
        .or(`mock_test_id.eq.${safeTestId},mock_test_id.is.null`)
    }
    if (branch) query = query.eq('users.branch', branch)
    return query
  }
  const fields = [
    'id,user_id,test_name,subject,score,total_marks,percentile,duration,attempted_at,correct,incorrect,unanswered,total_questions,mock_test_id,mock_test_attempt_id',
    'users!test_results_user_id_fkey!inner(id,name,email,mhcet_id,branch)',
    `mock_test_attempts!test_results_mock_test_attempt_id_fkey${assignmentId ? '!inner' : ''}(id,assignment_id,started_at,time_spent,status,result_id)`,
  ].join(',')
  let query = buildQuery(fields, { count: 'exact' })
  if (search) {
    const safeSearch = String(search).replace(/[,%()*\\]/g, ' ').trim().slice(0, 100).replace(/"/g, '')
    if (safeSearch) {
      query = query.or(`name.ilike."%${safeSearch}%",email.ilike."%${safeSearch}%",mhcet_id.ilike."%${safeSearch}%"`, { foreignTable: 'users' })
    }
  }
  if (Number.isFinite(minScore)) query = query.gte('score', minScore)
  if (Number.isFinite(maxScore)) query = query.lte('score', maxScore)
  if (fromDate) query = query.gte('attempted_at', fromDate)
  if (toDate) query = query.lte('attempted_at', toDate)
  if (sort === 'highest') query = query.order('score', { ascending: false })
  if (sort === 'lowest') query = query.order('score', { ascending: true })
  if (sort === 'name') query = query.order('name', { ascending: true, foreignTable: 'users' })
  query = query
    .order('attempted_at', { ascending: sort === 'oldest' })
    .order('id', { ascending: false })
    .range((safePage - 1) * safePageSize, safePage * safePageSize - 1)

  const { data, error, count } = await query
  if (error) throw error

  const statsQuery = buildQuery(
    `id,score,total_marks,mock_test_attempts!test_results_mock_test_attempt_id_fkey${assignmentId ? '!inner' : ''}(result_id),users!test_results_user_id_fkey!inner(id)`,
  )
  const statistics = []
  for (let from = 0; ; from += 1000) {
    const { data: rows, error: statsError } = await statsQuery.range(from, from + 999)
    if (statsError) throw statsError
    statistics.push(...(rows || []).filter(row => {
      const attempt = Array.isArray(row.mock_test_attempts) ? row.mock_test_attempts[0] : row.mock_test_attempts
      return !assignmentId || String(attempt?.result_id) === String(row.id)
    }))
    if (!rows || rows.length < 1000) break
  }

  const results = (data || []).flatMap(row => {
    const user = Array.isArray(row.users) ? row.users[0] : row.users
    const attempt = Array.isArray(row.mock_test_attempts) ? row.mock_test_attempts[0] : row.mock_test_attempts
    if (!user || (assignmentId && (!attempt || String(attempt.result_id) !== String(row.id)))) return []
    return [{
      ...testResultToCamel(row),
      userId: {
        _id: user.id,
        name: user.name || 'Student',
        email: user.email || '',
        mhcetId: user.mhcet_id || '',
        branch: user.branch || '',
      },
      branch: user.branch || '',
      startedAt: attempt?.started_at || null,
      timeSpent: Number(attempt?.time_spent ?? row.duration ?? 0),
      attemptStatus: attempt?.status || 'submitted',
    }]
  })

  const scores = statistics.map(row => Number(row.score) || 0)
  const average = scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : 0
  const scoreBounds = scores.reduce((bounds, score) => ({
    highest: Math.max(bounds.highest, score),
    lowest: Math.min(bounds.lowest, score),
  }), { highest: Number.NEGATIVE_INFINITY, lowest: Number.POSITIVE_INFINITY })
  return {
    results,
    total: count || 0,
    page: safePage,
    pageSize: safePageSize,
    summary: {
      appeared: scores.length,
      averageScore: scores.length ? Math.round(average * 100) / 100 : null,
      highestScore: scores.length ? scoreBounds.highest : null,
      lowestScore: scores.length ? scoreBounds.lowest : null,
      maximumMarks: statistics.length ? Number(statistics[0].total_marks) || 0 : 0,
    },
  }
}

const subscribeToTestResults = (onChange, onStatus) => {
  const channel = supabase
    .channel(`admin-exam-results-${require('crypto').randomUUID()}`)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'test_results',
    }, onChange)
  channel.subscribe(onStatus)
  return channel
}

const removeTestResultsSubscription = channel => supabase.removeChannel(channel)

const deleteMockTestAssignment = async (id) => {
  const { data, error } = await supabase
    .from('mock_test_assignments')
    .delete()
    .eq('id', id)
    .select()
    .maybeSingle()
  if (error) throw error
  return assignmentToCamel(data)
}

const getMockTestAttemptById = async (id) => {
  const { data, error } = await supabase.from('mock_test_attempts').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return attemptToCamel(data)
}

const createMockTestAttempt = async (data) => {
  const { data: student } = await supabase
    .from('users')
    .select('branch_id')
    .eq('id', data.studentId)
    .maybeSingle()
  const { data: row, error } = await supabase.from('mock_test_attempts').insert({
    assignment_id: data.assignmentId,
    mock_test_id: data.mockTestId,
    student_id: data.studentId,
    branch_id: student?.branch_id || null,
    attempt_number: data.attemptNumber,
    total_marks: data.totalMarks,
    question_ids: data.questionIds,
    option_orders: data.optionOrders || {},
  }).select().single()
  if (error) throw error
  return attemptToCamel(row)
}

const updateMockTestAttempt = async (id, updates) => {
  const payload = { updated_at: new Date().toISOString() }
  if (updates.answers !== undefined) payload.answers = updates.answers
  if (updates.timeSpent !== undefined) payload.time_spent = updates.timeSpent
  if (updates.questionTimeSpent !== undefined) payload.question_time_spent = updates.questionTimeSpent
  if (updates.status !== undefined) payload.status = updates.status
  if (updates.submittedAt !== undefined) payload.submitted_at = updates.submittedAt
  if (updates.score !== undefined) payload.score = updates.score
  if (updates.resultId !== undefined) payload.result_id = updates.resultId
  const { data, error } = await supabase.from('mock_test_attempts').update(payload).eq('id', id).select().single()
  if (error) throw error
  return attemptToCamel(data)
}

const expireMockTestAttempt = async (id, expiredAt, timeSpent, questionTimeSpent) => {
  const updates = {
    status: 'expired',
    submitted_at: expiredAt,
    time_spent: timeSpent,
    updated_at: new Date().toISOString(),
  }
  if (questionTimeSpent !== undefined) updates.question_time_spent = questionTimeSpent
  const { data, error } = await supabase
    .from('mock_test_attempts')
    .update(updates)
    .eq('id', id)
    .eq('status', 'in_progress')
    .select()
    .maybeSingle()
  if (error) throw error
  return attemptToCamel(data)
}

const claimMockTestAttemptSubmission = async (id, studentId, updates) => {
  const { data, error } = await supabase
    .from('mock_test_attempts')
    .update({
      status: 'submitted',
      submitted_at: updates.submittedAt,
      answers: updates.answers,
      time_spent: updates.timeSpent,
      question_time_spent: updates.questionTimeSpent || {},
      score: updates.score,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('student_id', studentId)
    .eq('status', 'in_progress')
    .select()
    .maybeSingle()
  if (error) throw error
  return attemptToCamel(data)
}

// ---------------- TEST RESULT OPERATIONS & SERVER SCORING ----------------
const syncMockTestAttemptStats = async ({ testName, score, totalMarks }) => {
  if (!testName) return
  const percentage = totalMarks > 0 ? (Number(score) / Number(totalMarks)) * 100 : 0
  const { error } = await supabase.rpc('sync_mock_test_attempt_stats', {
    p_test_name: testName,
    p_percentage: percentage,
  })
  if (error) throw error
}

const createTestResult = async (resultData) => {
  const { data: student } = await supabase
    .from('users')
    .select('branch_id')
    .eq('id', resultData.userId)
    .maybeSingle()
  const payload = {
    user_id: resultData.userId,
    branch_id: student?.branch_id || null,
    test_name: resultData.testName,
    subject: resultData.subject || null,
    score: Number(resultData.score),
    total_marks: Number(resultData.totalMarks),
    percentile: resultData.percentile ? Number(resultData.percentile) : null,
    duration: resultData.duration ? Number(resultData.duration) : null,
    correct: resultData.correct ? Number(resultData.correct) : 0,
    incorrect: resultData.incorrect ? Number(resultData.incorrect) : 0,
    unanswered: resultData.unanswered ? Number(resultData.unanswered) : 0,
    total_questions: resultData.totalQuestions ? Number(resultData.totalQuestions) : 0,
    subject_wise_scores: resultData.subjectWiseScores || [],
    answers: resultData.answers || {},
    question_time_spent: resultData.questionTimeSpent || {},
    question_ids: resultData.questionIds || [],
    ...(resultData.mockTestId ? { mock_test_id: resultData.mockTestId } : {}),
    ...(resultData.mockTestAttemptId ? { mock_test_attempt_id: resultData.mockTestAttemptId } : {}),
    ...(resultData.submissionKey ? { submission_key: resultData.submissionKey } : {}),
  }
  let data
  let error
  let alreadyCreated = false
  if (resultData.mockTestId) {
    const response = await supabase.rpc('create_mock_test_result_with_limit', {
      p_result: payload,
      p_mock_test_id: resultData.mockTestId,
    })
    data = Array.isArray(response.data) ? response.data[0] : response.data
    error = response.error
  } else {
    const response = await supabase.from('test_results').insert(payload).select().single()
    data = response.data
    error = response.error
  }
  if (error?.code === '23505' && (resultData.mockTestAttemptId || resultData.submissionKey)) {
    let lookup = supabase
      .from('test_results')
      .select('*')
    if (resultData.mockTestAttemptId) {
      lookup = lookup.eq('mock_test_attempt_id', resultData.mockTestAttemptId)
    } else {
      lookup = lookup.eq('user_id', resultData.userId).eq('submission_key', resultData.submissionKey)
    }
    const { data: existing, error: lookupError } = await lookup.maybeSingle()
    if (lookupError) throw lookupError
    if (!existing) throw error
    data = existing
    alreadyCreated = true
  } else if (error) {
    throw error
  }

  try {
    if (alreadyCreated) return testResultToCamel(data)
    await syncMockTestAttemptStats({
      testName: resultData.testName,
      score: Number(resultData.score),
      totalMarks: Number(resultData.totalMarks),
    })
  } catch (syncError) {
    console.warn('Failed to sync mock test attempts:', syncError)
  }

  return testResultToCamel(data)
}

/**
 * Authoritative server-side test scoring
 * Calculates official score and breakdown from verified questions and submitted answers
 */
const calculateAndCreateTestResult = async ({ userId, testName, answers = {}, duration = 0, questionIds = [], questionTimeSpent = {}, mockTestId = null, submissionKey = null }) => {
  let mockTest = null
  if (mockTestId) {
    mockTest = await getMockTestById(mockTestId)
    if (!mockTest || mockTest.status !== 'active') {
      const error = new Error('This mock test is not available.')
      error.code = 'MOCK_TEST_NOT_AVAILABLE'
      throw error
    }
    const requested = Array.isArray(questionIds) ? questionIds.map(String).sort() : []
    const assigned = (mockTest.questionIds || []).map(String).sort()
    if (requested.length !== assigned.length || requested.some((id, index) => id !== assigned[index])) {
      const error = new Error('Submitted questions do not match this mock test.')
      error.code = 'MOCK_TEST_QUESTION_MISMATCH'
      throw error
    }
    questionIds = mockTest.questionIds || []
    testName = mockTest.title
    duration = mockTest.duration
  }

  // Fetch active questions with answer keys internally
  const requestedQuestionIds = Array.isArray(questionIds) && questionIds.length
    ? questionIds.map(String).filter(Boolean)
    : Object.keys(answers).map(String)
  const allQuestions = await getQuestions(
    requestedQuestionIds.length ? { isActive: true, ids: requestedQuestionIds } : { isActive: true },
    { isAdmin: true },
  )

  let correct = 0
  let incorrect = 0
  let score = 0
  let totalMarks = 0
  const subjectMap = new Map()

  for (const q of allQuestions) {
    const qId = String(q.id || q._id)
    const marks = Number(q.marks) || 2
    const negativeMarks = Number(q.negativeMarks) || 0
    const subject = q.subject || 'General'

    totalMarks += marks

    if (!subjectMap.has(subject)) {
      subjectMap.set(subject, { correct: 0, total: 0, marks: 0, maxMarks: 0 })
    }
    const subjData = subjectMap.get(subject)
    subjData.total += 1
    subjData.maxMarks += marks

    if (answers[qId] !== undefined && answers[qId] !== null) {
      const selectedOption = Number(answers[qId])
      if (selectedOption === Number(q.correctIndex)) {
        correct += 1
        score += marks
        subjData.correct += 1
        subjData.marks += marks
      } else {
        incorrect += 1
        const isCetExam = !testName?.toLowerCase().includes('jee') && !testName?.toLowerCase().includes('neet')
        const deduction = isCetExam ? 0 : negativeMarks
        score = Math.max(0, score - deduction)
        subjData.marks = Math.max(0, subjData.marks - deduction)
      }
    }
  }

  const answeredCount = correct + incorrect
  const unanswered = Math.max(0, allQuestions.length - answeredCount)
  const percentile = totalMarks > 0 ? Math.round(((score / totalMarks) * 100) * 10) / 10 : 0

  const subjectWiseScores = Array.from(subjectMap.entries()).map(([subject, data]) => ({
    subject,
    score: data.marks,
    maxScore: data.maxMarks,
    percentage: data.maxMarks > 0 ? Math.round((data.marks / data.maxMarks) * 100) : 0,
  }))

  const maxQuestionTime = Math.min(Math.max(Number(duration) || 0, 0), 36000)
  const validQuestionIds = new Set(allQuestions.map(question => String(question._id || question.id)))
  const questionTimeEntries = Object.entries(questionTimeSpent || {})
  if (questionTimeEntries.some(([id, seconds]) =>
    !validQuestionIds.has(id)
    || !Number.isInteger(Number(seconds))
    || Number(seconds) < 0
    || Number(seconds) > maxQuestionTime)
    || questionTimeEntries.reduce((sum, [, seconds]) => sum + Number(seconds), 0) > maxQuestionTime) {
    throw Object.assign(new Error('Question timings contain an invalid question or time value.'), { status: 400 })
  }

  const payload = {
    userId,
    submissionKey,
    mockTestId: mockTest?._id || null,
    testName: testName || 'MHT-CET Mock Test',
    subject: 'Mock Test',
    score: Math.max(0, score),
    totalMarks,
    percentile,
    duration: Number(duration) || 0,
    correct,
    incorrect,
    unanswered,
    totalQuestions: allQuestions.length,
    subjectWiseScores,
    answers,
    questionTimeSpent: Object.fromEntries(questionTimeEntries.map(([id, seconds]) => [id, Number(seconds)])),
    questionIds: allQuestions.map((question) => String(question._id || question.id)),
  }

  return await createTestResult(payload)
}

const getTestResultsByUserId = async (userId, { page = 1, limit = 100, summaryOnly = false } = {}) => {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1
  const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 500) : 100
  const fields = summaryOnly
    ? 'id,user_id,test_name,subject,score,total_marks,percentile,duration,attempted_at,correct,incorrect,unanswered,total_questions,subject_wise_scores,mock_test_id,mock_test_attempt_id,created_at,updated_at'
    : 'id,user_id,test_name,subject,score,total_marks,percentile,duration,attempted_at,correct,incorrect,unanswered,total_questions,subject_wise_scores,answers,question_ids,question_time_spent,mock_test_id,mock_test_attempt_id,created_at,updated_at'
  const { data, error } = await supabase
    .from('test_results')
    .select(fields)
    .eq('user_id', userId)
    .order('attempted_at', { ascending: false })
    .range((safePage - 1) * safeLimit, safePage * safeLimit - 1)
  if (error) throw error
  return (data || []).map(testResultToCamel)
}

const getAllTestResults = async ({ summaryOnly = false } = {}) => {
  const fields = summaryOnly
    ? 'id,user_id,test_name,subject,score,total_marks,percentile,duration,attempted_at,correct,incorrect,unanswered,total_questions,subject_wise_scores,created_at,updated_at'
    : '*'
  const pageSize = 1000
  const results = []

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('test_results')
      .select(fields)
      .order('attempted_at', { ascending: false })
      .range(from, from + pageSize - 1)
    if (error) throw error
    results.push(...(data || []).map(testResultToCamel))
    if (!data || data.length < pageSize) break
  }

  return results
}

const getAdminDashboardOverview = async (branchName = null) => {
  const now = new Date()
  const todayStart = new Date(now)
  todayStart.setHours(0, 0, 0, 0)
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()
  const yearStart = new Date(now.getFullYear(), 0, 1).toISOString()

  let branchId = null
  if (branchName) {
    const { data: branchRow } = await supabase
      .from('branches')
      .select('id')
      .eq('name', branchName)
      .maybeSingle()
    branchId = branchRow?.id || null
  }
  const studentsQuery = supabase.from('users').select('id', { count: 'exact', head: true }).eq('role', 'student').eq('status', 'approved')
  const mockTestsQuery = supabase.from('mock_tests').select('id', { count: 'exact', head: true })
  const activeMockTestsQuery = supabase.from('mock_tests').select('id', { count: 'exact', head: true }).eq('status', 'active')
  const attemptsTodayQuery = supabase.from('test_results').select('id', { count: 'exact', head: true }).gte('attempted_at', todayStart.toISOString())
  if (branchId) {
    studentsQuery.eq('branch_id', branchId)
    mockTestsQuery.eq('branch_id', branchId)
    activeMockTestsQuery.eq('branch_id', branchId)
    attemptsTodayQuery.eq('branch_id', branchId)
  }
  const [students, mockTests, activeMockTests, questions, attemptsToday, yearlyAnalytics] = await Promise.all([
    studentsQuery,
    mockTestsQuery,
    activeMockTestsQuery,
    supabase.from('questions').select('id', { count: 'exact', head: true }).eq('is_active', true),
    attemptsTodayQuery,
    supabase.rpc('get_super_admin_analytics', {
      metric_name: 'attempts',
      from_time: yearStart,
      bucket_unit: 'month',
      timezone_name: 'UTC',
    }),
  ])

  const coreResults = [students, mockTests, activeMockTests, questions, attemptsToday]
  const failure = coreResults.find(result => result.error)
  if (failure) throw failure.error

  const yearlyAttemptCounts = Array(12).fill(0)
  if (yearlyAnalytics.error) {
    console.warn('Admin dashboard yearly analytics unavailable:', yearlyAnalytics.error.message)
  } else {
    for (const bucket of yearlyAnalytics.data || []) {
      yearlyAttemptCounts[new Date(bucket.bucket_start).getUTCMonth()] = Number(bucket.total) || 0
    }
  }

  const pageSize = 1000
  const resultRows = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('test_results')
      .select('id,user_id,test_name,score,total_marks,percentile,attempted_at')
      .gte('attempted_at', thirtyDaysAgo)
      .order('attempted_at', { ascending: false })
      .range(from, from + pageSize - 1)
    if (error) throw error
    resultRows.push(...(data || []))
    if (!data || data.length < pageSize) break
  }

  const activityUserIds = [...new Set(resultRows.slice(0, 30).map(result => result.user_id).filter(Boolean))]
  let usersById = new Map()
  if (activityUserIds.length) {
    const { data, error } = await supabase
      .from('users')
      .select('id,name,email,branch')
      .in('id', activityUserIds)
    if (error) throw error
    usersById = new Map((data || []).map(user => [String(user.id), user]))
  }

  const testResults = resultRows.map((row, index) => {
    const result = testResultToCamel(row)
    const user = index < 30 ? usersById.get(String(row.user_id)) : null
    return {
      ...result,
      userId: user ? {
        _id: user.id,
        id: user.id,
        name: user.name,
        email: user.email,
        branch: user.branch,
      } : result.userId,
    }
  })
  const dailyAttemptCounts = Array(30).fill(0)
  for (const result of testResults) {
    const age = Math.floor((now.getTime() - new Date(result.attemptedAt).getTime()) / (24 * 60 * 60 * 1000))
    if (age >= 0 && age < 30) dailyAttemptCounts[29 - age] += 1
  }

  return {
    stats: {
      totalStudents: students.count || 0,
      totalMockTests: mockTests.count || 0,
      activeMockTests: activeMockTests.count || 0,
      questionCount: questions.count || 0,
      attemptsToday: attemptsToday.count || 0,
    },
    dailyAttemptCounts,
    yearlyAttemptCounts,
    testResults,
  }
}

const getTestResultById = async (id) => {
  const { data, error } = await supabase.from('test_results').select('*').eq('id', id).single()
  if (error || !data) return null
  return testResultToCamel(data)
}

const notificationToCamel = row => ({
  _id: row.id,
  category: row.category,
  title: row.title,
  message: row.message,
  targetPage: row.target_page,
  targetType: row.target_type,
  targetId: row.target_id,
  readAt: row.read_at,
  createdAt: row.created_at,
})

const createNotifications = async notifications => {
  if (!notifications.length) return []
  const rows = notifications.map(notification => ({
    user_id: notification.userId,
    category: notification.category,
    title: notification.title,
    message: notification.message,
    target_page: notification.targetPage,
    target_type: notification.targetType || null,
    target_id: notification.targetId || null,
    dedupe_key: notification.dedupeKey,
  }))
  const { data, error } = await supabase
    .from('notifications')
    .upsert(rows, { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true })
    .select('id')
  if (error) throw error
  return data || []
}

const getNotifications = async (userId, { limit, offset }) => {
  const [page, unread] = await Promise.all([
    supabase.from('notifications')
      .select('*', { count: 'exact' })
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1),
    supabase.from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .is('read_at', null),
  ])
  if (page.error) throw page.error
  if (unread.error) throw unread.error
  return {
    notifications: (page.data || []).map(notificationToCamel),
    total: page.count || 0,
    unreadCount: unread.count || 0,
    hasMore: offset + (page.data || []).length < (page.count || 0),
  }
}

const markNotificationRead = async (userId, id) => {
  const { data, error } = await supabase.from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('id', id)
    .select('*')
    .maybeSingle()
  if (error) throw error
  return data ? notificationToCamel(data) : null
}

const markAllNotificationsRead = async userId => {
  const { error } = await supabase.from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('user_id', userId)
    .is('read_at', null)
  if (error) throw error
}

const deleteNotification = async (userId, id) => {
  const { data, error } = await supabase.from('notifications')
    .delete()
    .eq('user_id', userId)
    .eq('id', id)
    .select('id')
    .maybeSingle()
  if (error) throw error
  return Boolean(data)
}

const clearNotifications = async userId => {
  const { error } = await supabase.from('notifications').delete().eq('user_id', userId)
  if (error) throw error
}

module.exports = {
  invalidateSessionTimeoutCache,
  invalidateAuthSessionPolicyCache,
  getSessionInactivityTimeoutSeconds,
  getAuthSessionPolicy,
  getAuthSessionPolicies,
  updateAuthSessionPolicy,
  updateAuthSessionPolicies,
  getSessionPolicyRole,
  getSystemSetting,
  // User
  findUserById,
  getUserBranchesByIds,
  findMfaUserById,
  findUserByEmail,
  findUserByMhcetId,
  findUserByAdminCode,
  createUser,
  updateUser,
  deleteUser,
  deleteStudentAccount,
  getAllUsers,
  getUsersPage,
  getStudentRegistrationStats,
  getApprovedStudentsForAssignment,
  getAdminUsersForNotifications,

  // Session
  createSession,
  findSessionById,
  updateSession,
  deleteSession,
  deleteUserSessions,
  getUserSessions,
  revokeOtherUserSessions,
  revokeUserSessions,
  revokeUserSession,
  enforceUserSessionLimit,

  // Administrator MFA
  getAdminAuthLock,
  recordAdminAuthFailure,
  clearAdminAuthFailures,
  createAdminMfaChallenge,
  findAdminMfaChallenge,
  markAdminMfaChallengeUsed,
  completeAdminTotpSetup,
  consumeAdminTotpCounter,
  consumeAdminBackupCode,
  disableUserTotp,
  getAdminAuthAttempts,
  getUserLoginHistory,

  // Refresh Token
  createRefreshToken,
  findRefreshTokenByHash,
  updateRefreshToken,
  rotateAuthRefreshToken,
  revokeUserRefreshTokens,

  // Login History
  createLoginHistory,

  // Question
  getQuestions,
  getQuestionById,
  createQuestion,
  updateQuestion,
  deleteQuestion,
  getQuestionFingerprints,
  sanitizeQuestion,

  // Mock Test
  getMockTests,
  getMockTestById,
  getActiveMockTestByTitle,
  createMockTest,
  updateMockTest,
  deleteMockTest,
  createMockTestAssignment,
  getMockTestAssignments,
  getStandaloneMockTestReportSource,
  getExamReportResultsPage,
  subscribeToTestResults,
  removeTestResultsSubscription,
  getMockTestAssignmentsToProcess,
  activateDueScheduledMockTests,
  activateScheduledMockTest,
  getMockTestAssignmentById,
  updateMockTestAssignment,
  transitionMockTestAssignment,
  deleteMockTestAssignment,
  getMockTestAttempts,
  createMockTestFullscreenExitEvent,
  getMockTestFullscreenExitEvents,
  recordMockTestIntegrityEvent,
  getTeacherExamReportSource,
  getExpiredMockTestAttemptsNeedingEvaluation,
  getSubmittedMockTestAttemptsNeedingEvaluation,
  claimExpiredMockTestAttempt,
  getMockTestAttemptById,
  createMockTestAttempt,
  updateMockTestAttempt,
  expireMockTestAttempt,
  claimMockTestAttemptSubmission,

  // Test Result
  createTestResult,
  calculateAndCreateTestResult,
  getTestResultsByUserId,
  getAllTestResults,
  getAdminDashboardOverview,
  getTestResultById,
  createNotifications,
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  clearNotifications,
}
