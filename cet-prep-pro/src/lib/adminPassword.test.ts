import { describe, expect, it } from 'vitest'
import { isAdminPasswordValid, isPasswordValid } from './adminPassword'

describe('password policy', () => {
  it('requires at least 8 characters with mixed case, a number, and a symbol', () => {
    expect(isPasswordValid('Abcdef1@')).toBe(true)
    expect(isAdminPasswordValid('Abcdef1@')).toBe(true)
    expect(isPasswordValid('Abcde1@')).toBe(false)
    expect(isPasswordValid('Abcdefgh1@')).toBe(true)
    expect(isPasswordValid('abcdef1@')).toBe(false)
    expect(isPasswordValid('ABCDEF1@')).toBe(false)
    expect(isPasswordValid('Abcdefgh')).toBe(false)
    expect(isPasswordValid('Abcdef1 ')).toBe(false)
  })

  it('enforces bcrypt’s 72-byte limit', () => {
    expect(isPasswordValid(`A${'a'.repeat(69)}1@`)).toBe(true)
    expect(isPasswordValid(`A${'a'.repeat(70)}1@`)).toBe(false)
  })
})
