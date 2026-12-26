const { getAuthorizedAdminBranch, isSuperAdminUser } = require('./adminRoles')

const sameId = (left, right) => left !== null && left !== undefined
  && right !== null && right !== undefined
  && String(left) === String(right)

const sameCohort = (left, right) => left
  && right
  && String(left.branch) === String(right.branch)
  && Number(left.batch) === Number(right.batch)

const hasIntegrityReviewerScope = (user, scopes, cohort) => {
  if (user?.role === 'admin') {
    const branch = getAuthorizedAdminBranch(user)
    if (!branch) return isSuperAdminUser(user)
    return String(cohort?.branch || '') === branch
  }
  if (user?.role !== 'teacher' || !Array.isArray(scopes)) return false
  return scopes.some(scope => sameCohort(scope, cohort))
}
const canAccessIntegritySubmission = (user, submission, assignment, scopes) => {
  if (user?.role === 'student' && sameId(user.id || user._id, submission?.studentId)) return true
  return hasIntegrityReviewerScope(user, scopes, assignment)
}

module.exports = {
  hasIntegrityReviewerScope,
  canAccessIntegritySubmission,
}
