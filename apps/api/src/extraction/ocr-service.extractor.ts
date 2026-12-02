import { ParsedReceiptSchema } from '@receipt-tracker/contracts'
import type { Env } from '../config/env.schema'
import type { ExtractionInput, ExtractionResult, ReceiptExtractor } from './receipt-extractor'

const OCR_MODEL = 'paddleocr-ppocrv5-eslav'

interface OcrServiceResponse {
  receipt?: unknown
  validation?: { matchesTotal?: boolean }
}

export class OcrServiceExtractor implements ReceiptExtractor {
  readonly kind = 'ocr-service' as const

  constructor(
    private readonly env: Env,
    private readonly fallback: ReceiptExtractor,
  ) {}

  async extract(input: ExtractionInput): Promise<ExtractionResult> {
    const startedAt = Date.now()
    const failure = await this.tryOcr(input, startedAt)
    if (failure.ok) return failure
    if (!this.env.OCR_FALLBACK_TO_VISION) return failure

    const result = await this.fallback.extract(input)
    return {
      ...result,
      model: `${result.model} (ocr-fallback)`,
      raw: { ocrFallbackReason: failure.errorMessage, result: result.raw },
    }
  }

  private async tryOcr(input: ExtractionInput, startedAt: number): Promise<ExtractionResult> {
    const fail = (
      errorCode: NonNullable<ExtractionResult['errorCode']>,
      errorMessage: string,
      raw: unknown = null,
    ): ExtractionResult => ({
      ok: false,
      data: null,
      raw,
      model: OCR_MODEL,
      durationMs: Date.now() - startedAt,
      costMicros: 0,
      attempts: 1,
      errorCode,
      errorMessage,
    })

    try {
      const body = new FormData()
      body.append(
        'image',
        new Blob([new Uint8Array(input.imageBuffer)], { type: input.mimeType }),
        'receipt',
      )

      const response = await fetch(`${this.env.OCR_SERVICE_URL.replace(/\/+$/, '')}/extract`, {
        method: 'POST',
        headers: { 'X-Api-Token': this.env.OCR_SERVICE_TOKEN },
        body,
        signal: AbortSignal.timeout(this.env.OCR_SERVICE_TIMEOUT_MS),
      })

      if (!response.ok) return fail('EXTRACTION_FAILED', `OCR service responded ${response.status}`)

      const payload = (await response.json()) as OcrServiceResponse
      const parsed = ParsedReceiptSchema.safeParse(payload.receipt)
      if (!parsed.success) {
        return fail(
          'EXTRACTION_INVALID_RESPONSE',
          'OCR service returned an invalid receipt',
          payload,
        )
      }
      if (parsed.data.items.length === 0 || payload.validation?.matchesTotal !== true) {
        return fail(
          'EXTRACTION_INVALID_RESPONSE',
          'OCR service result does not match the receipt total',
          payload,
        )
      }

      return {
        ok: true,
        data: parsed.data,
        raw: payload,
        model: OCR_MODEL,
        durationMs: Date.now() - startedAt,
        costMicros: 0,
        attempts: 1,
      }
    } catch (error) {
      return fail('EXTRACTION_FAILED', (error as Error).message)
    }
  }
}
