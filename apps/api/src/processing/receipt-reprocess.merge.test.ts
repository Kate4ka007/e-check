import { describe, expect, it } from 'vitest'
import type { NormalizedReceipt } from './receipt-normalizer'
import { mergeReprocessResult } from './receipt-reprocess.merge'

const existing = {
  merchantId: 'old-merchant',
  purchasedAt: new Date('2026-01-01T12:00:00Z'),
  purchasedTime: '10:00',
  currency: 'USD',
  subtotalMinor: 100,
  taxTotalMinor: 10,
  discountTotalMinor: 5,
  totalMinor: 105,
  confidence: 'LOW' as const,
  fieldSources: {},
}

const normalized: NormalizedReceipt = {
  merchantId: 'new-merchant',
  purchasedAt: new Date('2026-02-02T12:00:00Z'),
  purchasedTime: '11:00',
  currency: 'BYN',
  subtotalMinor: 200,
  taxTotalMinor: 20,
  discountTotalMinor: 0,
  totalMinor: 220,
  confidence: 'HIGH',
  fieldSources: {
    merchantName: 'AI',
    purchasedAt: 'AI',
    purchasedTime: 'AI',
    currency: 'AI',
    totalMinor: 'AI',
    items: 'AI',
  },
  items: [],
  rawResultKey: 'raw/key.json',
  rawResultExpiresAt: new Date('2026-03-01T00:00:00Z'),
}

describe('mergeReprocessResult', () => {
  it('takes the new result when nothing was edited by the user', () => {
    const merged = mergeReprocessResult(existing, normalized)
    expect(merged.merchantId).toBe('new-merchant')
    expect(merged.totalMinor).toBe(220)
    expect(merged.currency).toBe('BYN')
    expect(merged.confidence).toBe('HIGH')
    expect(merged.preserveItems).toBe(false)
    expect(merged.fieldSources.totalMinor).toBe('AI')
  })

  it('keeps fields edited by the user', () => {
    const merged = mergeReprocessResult(
      {
        ...existing,
        fieldSources: { merchantName: 'USER', purchasedAt: 'USER', currency: 'USER' },
      },
      normalized,
    )
    expect(merged.merchantId).toBe('old-merchant')
    expect(merged.purchasedAt).toEqual(existing.purchasedAt)
    expect(merged.currency).toBe('USD')
    expect(merged.purchasedTime).toBe('11:00')
    expect(merged.totalMinor).toBe(220)
    expect(merged.fieldSources).toMatchObject({
      merchantName: 'USER',
      purchasedAt: 'USER',
      currency: 'USER',
      totalMinor: 'AI',
    })
  })

  it('keeps the previous confidence when the total was edited by the user', () => {
    const merged = mergeReprocessResult(
      { ...existing, fieldSources: { totalMinor: 'USER' } },
      normalized,
    )
    expect(merged.totalMinor).toBe(105)
    expect(merged.confidence).toBe('LOW')
  })

  it('preserves items edited by the user', () => {
    const merged = mergeReprocessResult(
      { ...existing, fieldSources: { items: 'USER' } },
      normalized,
    )
    expect(merged.preserveItems).toBe(true)
    expect(merged.confidence).toBe('LOW')
    expect(merged.fieldSources.items).toBe('USER')
  })

  it('treats invalid stored field sources as empty', () => {
    for (const fieldSources of [null, 'USER', ['USER']]) {
      const merged = mergeReprocessResult({ ...existing, fieldSources }, normalized)
      expect(merged.merchantId).toBe('new-merchant')
      expect(merged.preserveItems).toBe(false)
    }
  })
})
