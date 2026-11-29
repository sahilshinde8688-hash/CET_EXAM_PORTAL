const crypto = require('node:crypto')
const bcrypt = require('bcryptjs')
const { isStrongAdminPassword } = require('./adminMfa')

const legacyPasswordMatches = (supplied, stored) => {
  if (typeof supplied !== 'string' || typeof stored !== 'string') return false
  const suppliedBuffer = Buffer.from(supplied)
  const storedBuffer = Buffer.from(stored)
  return suppliedBuffer.length === storedBuffer.length
    && crypto.timingSafeEqual(suppliedBuffer, storedBuffer)
}

const passwordMatches = async (inputPassword, user, updateUser) => {
  if (!inputPassword || !user || typeof updateUser !== 'function') return false

  const isAdmin = user.role === 'admin'
  const supplied = isAdmin ? String(inputPassword) : String(inputPassword).trim()
  const storedPassword = typeof user.password === 'string' ? user.password : ''
  const mhcetPassword = typeof user.mhcetPassword === 'string' ? user.mhcetPassword : ''

  if (/^\$2[aby]\$/.test(storedPassword)) {
    const matches = await bcrypt.compare(supplied, storedPassword)
    if (matches && isAdmin && !isStrongAdminPassword(supplied)) {
      await updateUser(user.id, { mustResetPassword: true })
      user.mustResetPassword = true
    }
    return matches
  }

  const legacyPasswordMatchesStored = legacyPasswordMatches(supplied, storedPassword.trim())
  const legacyMhcetPasswordMatches = !isAdmin
    && legacyPasswordMatches(supplied, mhcetPassword.trim())

  if (!legacyPasswordMatchesStored && !legacyMhcetPasswordMatches) return false

  const passwordHash = await bcrypt.hash(supplied, 12)
  const updates = {
    password: passwordHash,
    mhcetPassword: null,
  }
  if (isAdmin) {
    updates.mustResetPassword = user.mustResetPassword === true || !isStrongAdminPassword(supplied)
  }

  await updateUser(user.id, updates)
  user.password = passwordHash
  user.mhcetPassword = null
  if (Object.prototype.hasOwnProperty.call(updates, 'mustResetPassword')) {
    user.mustResetPassword = updates.mustResetPassword
  }
  return true
}

module.exports = {
  legacyPasswordMatches,
  passwordMatches,
}
