import { describe, expect, it } from 'vitest'
import { LoginRequestSchema, RegisterRequestSchema } from './auth.js'

const register = {
  email: 'Kate@Example.COM',
  password: '1234567890',
  timezone: 'Europe/Minsk',
  baseCurrency: 'byn',
}

describe('RegisterRequestSchema', () => {
  it('lowercases the email and uppercases the currency', () => {
    const parsed = RegisterRequestSchema.parse(register)
    expect(parsed.email).toBe('kate@example.com')
    expect(parsed.baseCurrency).toBe('BYN')
  })

  it('requires a password of at least 10 characters', () => {
    expect(RegisterRequestSchema.safeParse({ ...register, password: '123456789' }).success).toBe(
      false,
    )
    expect(RegisterRequestSchema.safeParse({ ...register, password: '1234567890' }).success).toBe(
      true,
    )
  })

  it('rejects an invalid email and an empty timezone', () => {
    expect(RegisterRequestSchema.safeParse({ ...register, email: 'not-an-email' }).success).toBe(
      false,
    )
    expect(RegisterRequestSchema.safeParse({ ...register, timezone: '' }).success).toBe(false)
  })

  it('requires a three-letter currency', () => {
    expect(RegisterRequestSchema.safeParse({ ...register, baseCurrency: 'BY' }).success).toBe(false)
  })
})

describe('LoginRequestSchema', () => {
  it('lowercases the email', () => {
    expect(LoginRequestSchema.parse({ email: 'Kate@Example.COM', password: 'x' }).email).toBe(
      'kate@example.com',
    )
  })

  it('rejects an empty password', () => {
    expect(LoginRequestSchema.safeParse({ email: 'kate@example.com', password: '' }).success).toBe(
      false,
    )
  })
})

describe('password max length', () => {
  it('rejects passwords longer than 128 characters', () => {
    const longPassword = 'a'.repeat(129)
    expect(
      RegisterRequestSchema.safeParse({
        email: 'a@b.cc',
        password: longPassword,
        timezone: 'Europe/Minsk',
        baseCurrency: 'BYN',
      }).success,
    ).toBe(false)
    expect(LoginRequestSchema.safeParse({ email: 'a@b.cc', password: longPassword }).success).toBe(
      false,
    )
  })
})
