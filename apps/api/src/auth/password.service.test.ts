import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@receipt-tracker/contracts'
import { PasswordService } from './password.service'

const service = new PasswordService()

function pwnedLine(password: string, count: number) {
  return createHash('sha1').update(password).digest('hex').toUpperCase().slice(5) + ':' + count
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PasswordService hashing', () => {
  it('verifies the original password and rejects another one', async () => {
    const hashed = await service.hashPassword('correct horse battery')
    expect(hashed).toMatch(/^\$argon2/)
    expect(hashed).not.toContain('correct horse battery')
    await expect(service.verifyPassword('correct horse battery', hashed)).resolves.toBe(true)
    await expect(service.verifyPassword('wrong password', hashed)).resolves.toBe(false)
  })

  it('uses a random salt', async () => {
    const first = await service.hashPassword('same password')
    const second = await service.hashPassword('same password')
    expect(first).not.toBe(second)
  })
})

describe('assertStrongEnough', () => {
  it('rejects passwords shorter than 10 characters', () => {
    expect(() => service.assertStrongEnough('123456789')).toThrow(ApiError)
    try {
      service.assertStrongEnough('123456789')
    } catch (error) {
      expect(error).toMatchObject({ code: 'AUTH_PASSWORD_TOO_WEAK', status: 422 })
    }
    expect(() => service.assertStrongEnough('1234567890')).not.toThrow()
  })
})

describe('assertNotPwned', () => {
  it('rejects a password found in the leak list', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('0000000000000000000000000000000000A:3\n' + pwnedLine('leaked password', 42)),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(service.assertNotPwned('leaked password')).rejects.toMatchObject({
      code: 'AUTH_PASSWORD_TOO_WEAK',
    })

    const [url] = fetchMock.mock.calls[0] as unknown as [string]
    const prefix = createHash('sha1')
      .update('leaked password')
      .digest('hex')
      .toUpperCase()
      .slice(0, 5)
    expect(url).toBe('https://api.pwnedpasswords.com/range/' + prefix)
  })

  it('accepts a password missing from the leak list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(pwnedLine('other password', 1))),
    )
    await expect(service.assertNotPwned('unique password')).resolves.toBeUndefined()
  })

  it('does not block registration when the leak service fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('error', { status: 503 })),
    )
    await expect(service.assertNotPwned('unique password')).resolves.toBeUndefined()

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('network'))),
    )
    await expect(service.assertNotPwned('unique password')).resolves.toBeUndefined()
  })
})
