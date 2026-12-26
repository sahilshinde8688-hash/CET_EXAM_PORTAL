const SUPER_ADMIN_EMAIL = 'cetnova26@gmail.com'

const isSuperAdminUser = (user) => user?.role === 'admin'
  && String(user.email || '').trim().toLowerCase() === SUPER_ADMIN_EMAIL

const getEffectiveAdminRole = (user) => {
  if (user?.role !== 'admin') return user?.adminRole || null
  return isSuperAdminUser(user) ? 'Super Admin' : 'ADMIN'
}

const hasAdminPrivileges = (user) => user?.role === 'admin'
  && (user.status === 'approved' || user.status == null)
  && ['Super Admin', 'ADMIN'].includes(user.adminRole)

const getAuthorizedAdminBranch = (user) => {
  if (!hasAdminPrivileges(user) || isSuperAdminUser(user)) return null
  const branch = String(user.branch || '').trim()
  return ['Worli', 'Byculla', 'Prabhadevi'].includes(branch) ? branch : null
}

const canAdminAccessUser = (admin, targetUser) => {
  if (!hasAdminPrivileges(admin)) return false
  if (isSuperAdminUser(admin)) return true
  const branch = getAuthorizedAdminBranch(admin)
  return Boolean(branch && String(targetUser?.branch || '').trim() === branch)
}

module.exports = {
  SUPER_ADMIN_EMAIL,
  isSuperAdminUser,
  getEffectiveAdminRole,
  hasAdminPrivileges,
  getAuthorizedAdminBranch,
  canAdminAccessUser,
}
