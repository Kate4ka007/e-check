import Redis from 'ioredis'
import type { Env } from '../config/env.schema'
import { parseModelList } from '../extraction/openrouter.client'
import { PROMPT_VERSION } from '../extraction/prompts'
import type { ExtractionResult, ExtractorKind } from '../extraction/receipt-extractor'

const EXTRACTION_CACHE_TTL_SECONDS = 30 * 24 * 60 * 60

export class ExtractionCache {
  private readonly redis: Redis

  constructor(private readonly env: Env) {
    this.redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true })
  }

  key(userId: string, fileSha256: string, kind: ExtractorKind): string {
    return `extraction-cache:${JSON.stringify([
      userId,
      fileSha256,
      kind,
      parseModelList(this.env.EXTRACTOR_MODELS),
      PROMPT_VERSION,
    ])}`
  }

  async get(key: string): Promise<ExtractionResult | null> {
    const value = await this.redis.get(key)
    return value === null ? null : (JSON.parse(value) as ExtractionResult)
  }

  async set(key: string, extraction: ExtractionResult): Promise<void> {
    await this.redis.set(key, JSON.stringify(extraction), 'EX', EXTRACTION_CACHE_TTL_SECONDS)
  }

  close(): void {
    this.redis.disconnect()
  }
}
