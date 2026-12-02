import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadEnv } from '../config/env.schema'
import { OcrServiceExtractor } from './ocr-service.extractor'
import type { ExtractionResult, ReceiptExtractor } from './receipt-extractor'

const baseEnv = {
  APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://x',
  REDIS_URL: 'redis://x',
  JWT_ACCESS_SECRET: 'x'.repeat(16),
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'b',
  S3_ACCESS_KEY: 'k',
  S3_SECRET_KEY: 's',
  EXTRACTOR_BASE_URL: 'https://openrouter.ai/api/v1',
  OCR_SERVICE_URL: 'https://ocr.example.test/',
  OCR_SERVICE_TOKEN: 'secret-token',
}

const input = { imageBuffer: Buffer.from('img'), mimeType: 'image/jpeg' }

const receipt = {
  merchantName: 'Shop',
  purchasedAt: '2026-12-01',
  purchasedTime: '21:18',
  currency: 'BYN',
  items: [
    {
      name: 'Milk',
      lineType: 'ITEM',
      quantity: '1',
      unit: 'PCS',
      unitPrice: '2.97',
      totalPrice: '2.97',
      categorySlug: 'groceries',
    },
  ],
  subtotal: '2.97',
  taxTotal: null,
  discountTotal: null,
  total: '2.97',
}

const visionResult: ExtractionResult = {
  ok: true,
  data: null,
  raw: 'vision-raw',
  model: 'vision-model',
  durationMs: 1,
  costMicros: 0,
  attempts: 1,
}

function createFallback(): ReceiptExtractor & { extract: ReturnType<typeof vi.fn> } {
  return { kind: 'vision', extract: vi.fn().mockResolvedValue(visionResult) }
}

function mockFetch(response: Response | Error) {
  const fetchMock = vi.fn(async () => {
    if (response instanceof Error) throw response
    return response
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('OcrServiceExtractor', () => {
  it('returns the service receipt when the total matches', async () => {
    const fetchMock = mockFetch(json({ receipt, validation: { matchesTotal: true } }))
    const fallback = createFallback()
    const extractor = new OcrServiceExtractor(loadEnv(baseEnv), fallback)

    const result = await extractor.extract(input)

    expect(result.ok).toBe(true)
    expect(result.data?.items).toHaveLength(1)
    expect(result.model).toBe('paddleocr-ppocrv5-eslav')
    expect(fallback.extract).not.toHaveBeenCalled()
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://ocr.example.test/extract')
    expect((init.headers as Record<string, string>)['X-Api-Token']).toBe('secret-token')
  })

  it('falls back to vision when the total does not match', async () => {
    mockFetch(json({ receipt, validation: { matchesTotal: false } }))
    const fallback = createFallback()
    const extractor = new OcrServiceExtractor(loadEnv(baseEnv), fallback)

    const result = await extractor.extract(input)

    expect(fallback.extract).toHaveBeenCalledOnce()
    expect(result.model).toBe('vision-model (ocr-fallback)')
  })

  it('falls back to vision on http errors and network failures', async () => {
    const fallback = createFallback()
    const extractor = new OcrServiceExtractor(loadEnv(baseEnv), fallback)

    mockFetch(json({ detail: 'invalid token' }, 401))
    await extractor.extract(input)
    mockFetch(new Error('timeout'))
    await extractor.extract(input)

    expect(fallback.extract).toHaveBeenCalledTimes(2)
  })

  it('fails without calling vision when the fallback is disabled', async () => {
    mockFetch(json({ detail: 'down' }, 503))
    const fallback = createFallback()
    const extractor = new OcrServiceExtractor(
      loadEnv({ ...baseEnv, OCR_FALLBACK_TO_VISION: 'false' }),
      fallback,
    )

    const result = await extractor.extract(input)

    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('EXTRACTION_FAILED')
    expect(fallback.extract).not.toHaveBeenCalled()
  })
})
