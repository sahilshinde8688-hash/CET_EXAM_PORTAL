export const PASSWORD_POLICY_MESSAGE =
  'Use at least 8 characters, including uppercase and lowercase letters, a number, and a symbol (maximum 72 UTF-8 bytes).'

export const isPasswordValid = (password: string): boolean =>
  new TextEncoder().encode(password).length <= 72
  && Array.from(password).length >= 8
  && /[a-z]/.test(password)
  && /[A-Z]/.test(password)
  && /\d/.test(password)
  && /[^A-Za-z0-9\s]/.test(password)

export const ADMIN_PASSWORD_POLICY_MESSAGE = PASSWORD_POLICY_MESSAGE
export const isAdminPasswordValid = isPasswordValid
