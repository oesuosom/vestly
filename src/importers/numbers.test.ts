import { describe, expect, it } from 'vitest'
import { decimalMarkIn, readNumber } from './numbers'

describe('readNumber', () => {
  it.each([
    ['1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['1 234,56', 1234.56],
    ['1.234.567', 1234567],
    ['1,234,567.8', 1234567.8],
    ['-1.234,5', -1234.5],
    ['\u221212,5', -12.5],
    ['.5', 0.5],
    ['0,125', 0.125],
    ['1234,567', 1234.567],
    ['1e-7', 1e-7],
    ['400', 400],
  ])('%s → %s', (text, n) => {
    expect(readNumber(text)).toBe(n)
  })

  it.each(['', 'abc', '1.23.45', '12,34,567', '1.2345,6', '1,5.', '-'])('"%s" is not a number', (text) => {
    expect(readNumber(text)).toBeNaN()
  })

  it('1.234 and 1,234 could be either: a decimal mark, unless told which one the file uses', () => {
    expect(readNumber('1.234')).toBe(1.234)
    expect(readNumber('1,234')).toBe(1.234)
    expect(readNumber('1.234', ',')).toBe(1234)
    expect(readNumber('1,234', '.')).toBe(1234)
    expect(readNumber('1,234', ',')).toBe(1.234)
  })
})

describe('decimalMarkIn', () => {
  it('the mark the numbers show', () => {
    expect(decimalMarkIn(['1.000', '12,50', ''])).toBe(',')
    expect(decimalMarkIn(['1,000', '12.50'])).toBe('.')
  })

  it('none when they don’t say, or disagree', () => {
    expect(decimalMarkIn(['1.000', '400'])).toBeUndefined()
    expect(decimalMarkIn(['12,50', '12.50'])).toBeUndefined()
  })
})
