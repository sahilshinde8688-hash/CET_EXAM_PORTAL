import { describe, expect, it } from 'vitest'
import { isAdminPasswordValid } from './adminPassword'

describe('admin password policy', () => {
  it('requires 12 characters with mixed case, a number, and a symbol', () => {
    expect(isAdminPasswordValid('Abcdefghijk1@')).toBe(true)
    expect(isAdminPasswordValid('Abcdefghijk@')).toBe(false)
    expect(isAdminPasswordValid('abcdefghijk1@')).toBe(false)
    expect(isAdminPasswordValid('ABCDEFGHIJK1@')).toBe(false)
    expect(isAdminPasswordValid('Abcdefghijk1')).toBe(false)
    expect(isAdminPasswordValid('Abcdefg1@')).toBe(false)
  })

  it('enforces bcrypt’s 72-byte limit', () => {
    expect(isAdminPasswordValid(`Abcdefghijk1@${'a'.repeat(59)}`)).toBe(true)
    expect(isAdminPasswordValid(`Abcdefghijk1@${'a'.repeat(60)}`)).toBe(false)
    expect(isAdminPasswordValid(`Abcdefghijk1@${'é'.repeat(30)}`)).toBe(false)
  })
})
