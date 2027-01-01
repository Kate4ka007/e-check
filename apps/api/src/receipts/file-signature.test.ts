import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { detectImageMime, hashBuffer, hashRequest } from './file-signature'

function heif(brand: string) {
  return Buffer.concat([
    Buffer.from([0, 0, 0, 0x18]),
    Buffer.from('ftyp'),
    Buffer.from(brand),
    Buffer.alloc(8),
  ])
}

describe('detectImageMime', () => {
  it('detects JPEG, PNG and WebP by signature', () => {
    expect(detectImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(detectImageMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      'image/png',
    )
    expect(detectImageMime(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp')
  })

  it('detects HEIC brands and AVIF', () => {
    expect(detectImageMime(heif('heic'))).toBe('image/heic')
    expect(detectImageMime(heif('mif1'))).toBe('image/heic')
    expect(detectImageMime(heif('avif'))).toBe('image/avif')
  })

  it('detects little- and big-endian TIFF', () => {
    expect(detectImageMime(Buffer.from([0x49, 0x49, 0x2a, 0x00]))).toBe('image/tiff')
    expect(detectImageMime(Buffer.from([0x4d, 0x4d, 0x00, 0x2a]))).toBe('image/tiff')
  })

  it('returns null for unknown, truncated or empty files', () => {
    expect(detectImageMime(Buffer.from('%PDF-1.7'))).toBeNull()
    expect(detectImageMime(Buffer.from([0xff, 0xd8]))).toBeNull()
    expect(detectImageMime(Buffer.alloc(0))).toBeNull()
    expect(detectImageMime(heif('qt  '))).toBeNull()
  })
})

describe('hashBuffer', () => {
  it('returns the sha256 hex digest', () => {
    expect(hashBuffer(Buffer.from('abc'))).toBe(createHash('sha256').update('abc').digest('hex'))
    expect(hashBuffer(Buffer.from('abc'))).toHaveLength(64)
  })
})

describe('hashRequest', () => {
  it('separates requests by file and entry mode', () => {
    const scan = hashRequest('abc', 'SCAN')
    expect(scan).toBe(hashRequest('abc', 'SCAN'))
    expect(scan).not.toBe(hashRequest('abc', 'MANUAL'))
    expect(hashRequest(null, 'MANUAL')).not.toBe(hashRequest('abc', 'MANUAL'))
  })
})
