import { describe, expect, it, vi } from 'vitest'
import { loadEnv } from '../config/env.schema'
import { createReceiptExtractor } from './extractor.factory'
import { MockExtractor } from './mock.extractor'
import { extractJson, parseModelList } from './openrouter.client'
import { VisionExtractor } from './vision.extractor'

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
  EXTRACTOR_API_KEY: 'test-key',
}

const input = { imageBuffer: Buffer.from('img'), mimeType: 'image/png' }

describe('createReceiptExtractor', () => {
  it('creates the extractor configured by EXTRACTOR_KIND', () => {
    expect(createReceiptExtractor(loadEnv(baseEnv)).kind).toBe('mock')
    expect(createReceiptExtractor(loadEnv({ ...baseEnv, EXTRACTOR_KIND: 'vision' })).kind).toBe(
      'vision',
    )
    expect(
      createReceiptExtractor(loadEnv({ ...baseEnv, EXTRACTOR_KIND: 'ocr-service' })).kind,
    ).toBe('ocr-service')
    expect(createReceiptExtractor(loadEnv({ ...baseEnv, EXTRACTOR_KIND: 'two-stage' })).kind).toBe(
      'vision',
    )
  })
})

describe('MockExtractor', () => {
  it('returns a valid receipt in the expected currency', async () => {
    const result = await new MockExtractor().extract({
      ...input,
      hints: { expectedCurrency: 'EUR' },
    })
    expect(result.ok).toBe(true)
    expect(result.data?.currency).toBe('EUR')
    expect(result.data?.items).toHaveLength(2)
    expect(result.model).toBe('mock')
  })
})

describe('parseModelList', () => {
  it('splits, trims and drops empty entries', () => {
    expect(parseModelList(' a/b , c/d,, ')).toEqual(['a/b', 'c/d'])
    expect(parseModelList('')).toEqual([])
  })
})

describe('extractJson', () => {
  it('parses plain JSON and fenced JSON', () => {
    expect(extractJson(' {"a":1} ')).toEqual({ a: 1 })
    expect(extractJson('```json\n{"a":2}\n```')).toEqual({ a: 2 })
  })

  it('extracts JSON surrounded by text', () => {
    expect(extractJson('Here is the result: {"a":3} thanks')).toEqual({ a: 3 })
  })

  it('throws when there is no JSON', () => {
    expect(() => extractJson('no json here')).toThrow(/not JSON/)
  })
})

describe('VisionExtractor', () => {
  function extractor() {
    return new VisionExtractor(
      loadEnv({ ...baseEnv, EXTRACTOR_KIND: 'vision', EXTRACTOR_MODELS: 'model-a' }),
    )
  }

  function mockCompletion(content: string) {
    const target = extractor()
    const create = vi.fn(async (_request: { messages: { content: unknown }[] }) => ({
      model: 'model-a',
      choices: [{ message: { content }, finish_reason: 'stop' }],
      usage: { cost: 0.000123 },
    }))
    ;(target as unknown as { client: unknown }).client = { chat: { completions: { create } } }
    return { target, create }
  }

  const receipt = {
    merchantName: 'Shop',
    purchasedAt: '2026-09-02',
    purchasedTime: '21:44',
    currency: 'BYN',
    items: [],
    subtotal: null,
    taxTotal: null,
    discountTotal: null,
    total: '3.00',
  }

  it('returns the parsed receipt and the cost in micros', async () => {
    const { target, create } = mockCompletion('```json\n' + JSON.stringify(receipt) + '\n```')
    const result = await target.extract(input)

    expect(result.ok).toBe(true)
    expect(result.data?.total).toBe('3')
    expect(result.costMicros).toBe(123)
    const request = create.mock.calls[0]![0]
    const parts = request.messages[1]?.content as { image_url?: { url: string } }[]
    expect(parts[1]?.image_url?.url).toBe('data:image/png;base64,aW1n')
  })

  it('reports an invalid model response', async () => {
    const { target } = mockCompletion(JSON.stringify({ ...receipt, items: 'none' }))
    const result = await target.extract(input)
    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('EXTRACTION_INVALID_RESPONSE')
    expect(result.errorMessage).toContain('items')
  })

  it('reports a response that is not JSON', async () => {
    const { target } = mockCompletion('I cannot read this receipt')
    const result = await target.extract(input)
    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('EXTRACTION_FAILED')
  })

  it('fails without models configured', async () => {
    const target = new VisionExtractor(loadEnv({ ...baseEnv, EXTRACTOR_KIND: 'vision' }))
    const result = await target.extract(input)
    expect(result.ok).toBe(false)
    expect(result.errorCode).toBe('EXTRACTION_FAILED')
    expect(result.errorMessage).toBe('EXTRACTOR_MODELS is empty')
  })
})
