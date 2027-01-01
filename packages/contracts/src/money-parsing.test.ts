import { describe, expect, it } from 'vitest'
import {
  currencyExponent,
  distributeSum,
  formatMinor,
  formatMoney,
  parseMoneyToMinor,
  parseQuantity,
} from './money.js'

describe('currencyExponent', () => {
  it('defaults to two decimals', () => {
    expect(currencyExponent(null)).toBe(2)
    expect(currencyExponent(undefined)).toBe(2)
    expect(currencyExponent('BYN')).toBe(2)
  })

  it('knows zero- and three-decimal currencies regardless of case', () => {
    expect(currencyExponent('jpy')).toBe(0)
    expect(currencyExponent('KRW')).toBe(0)
    expect(currencyExponent('kwd')).toBe(3)
  })
})

describe('parseMoneyToMinor', () => {
  it('returns null for missing or unparsable input', () => {
    expect(parseMoneyToMinor(null, 'BYN')).toBeNull()
    expect(parseMoneyToMinor(undefined, 'BYN')).toBeNull()
    expect(parseMoneyToMinor('   ', 'BYN')).toBeNull()
    expect(parseMoneyToMinor('abc', 'BYN')).toBeNull()
  })

  it('handles space grouping and mixed separators', () => {
    expect(parseMoneyToMinor('1 234,50', 'BYN')).toBe(123450)
    expect(parseMoneyToMinor('1,234.50', 'USD')).toBe(123450)
    expect(parseMoneyToMinor('1,234,567', 'BYN')).toBe(123456700)
  })

  it('treats three digits after the last separator as thousands grouping', () => {
    expect(parseMoneyToMinor('1.234', 'BYN')).toBe(123400)
    expect(parseMoneyToMinor('1.234', 'BHD')).toBe(1234000)
  })

  it('pads and truncates the fraction to the currency exponent', () => {
    expect(parseMoneyToMinor('1234.5', 'BYN')).toBe(123450)
    expect(parseMoneyToMinor('12', 'BYN')).toBe(1200)
    expect(parseMoneyToMinor('12', 'JPY')).toBe(12)
    expect(parseMoneyToMinor('1.2345', 'BHD')).toBe(1234)
  })

  it('keeps the sign for hyphen and unicode minus', () => {
    expect(parseMoneyToMinor('-5,00', 'BYN')).toBe(-500)
    expect(parseMoneyToMinor('−5,00', 'BYN')).toBe(-500)
  })

  it('ignores currency symbols and letters', () => {
    expect(parseMoneyToMinor('5 руб', 'BYN')).toBe(500)
  })
})

describe('formatMinor', () => {
  it('formats with the currency exponent', () => {
    expect(formatMinor(12817, 'BYN')).toBe('128.17')
    expect(formatMinor(5, 'BYN')).toBe('0.05')
    expect(formatMinor(1500, 'JPY')).toBe('1500')
    expect(formatMinor(1234, 'BHD')).toBe('1.234')
  })

  it('keeps the minus sign for negative amounts below one unit', () => {
    expect(formatMinor(-5, 'BYN')).toBe('-0.05')
    expect(formatMinor(-12817, 'BYN')).toBe('-128.17')
  })
})

describe('formatMoney', () => {
  it('shows a dash for missing amounts', () => {
    expect(formatMoney(null, 'BYN')).toBe('—')
    expect(formatMoney(undefined, 'BYN')).toBe('—')
  })

  it('formats without a currency code when it is unknown', () => {
    expect(formatMoney(12817, null)).toBe('128,17')
  })

  it('falls back to a plain number for an unknown currency code', () => {
    expect(formatMoney(100, 'XYZ')).toBe('1,00\u00a0XYZ')
  })
})

describe('distributeSum edge cases', () => {
  it('returns an empty list for no weights', () => {
    expect(distributeSum(100, [])).toEqual([])
  })

  it('splits evenly when all weights are zero or negative', () => {
    expect(distributeSum(10, [0, 0, 0])).toEqual([4, 3, 3])
    expect(distributeSum(10, [-1, 0])).toEqual([5, 5])
  })

  it('ignores negative weights', () => {
    expect(distributeSum(7, [-5, 1])).toEqual([0, 7])
  })

  it('keeps the total for negative sums', () => {
    const parts = distributeSum(-10, [1, 1, 1])
    expect(parts.reduce((a, b) => a + b, 0)).toBe(-10)
    expect(distributeSum(-7, [0, 0, 0])).toEqual([-3, -2, -2])
  })

  it('rejects a fractional total', () => {
    expect(() => distributeSum(10.5, [1])).toThrow(/integer minor units/)
  })
})

describe('parseQuantity', () => {
  it('defaults to one for missing or invalid values', () => {
    expect(parseQuantity(null)).toBe(1)
    expect(parseQuantity('')).toBe(1)
    expect(parseQuantity('abc')).toBe(1)
  })

  it('parses comma decimals and strips units', () => {
    expect(parseQuantity('0,532')).toBe(0.532)
    expect(parseQuantity('2 шт')).toBe(2)
  })
})
