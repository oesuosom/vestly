import { describe, expect, it } from 'vitest'
import type { ContributionTracking } from '@/types'
import { BUILT_IN_LIMITS, parseLimitNotices, yearLimit } from '@/domain/contributionLimits'
import { LIMIT_NOTICES } from '@/domain/limitNotices.fixture'

const parse = (year: number, forYear = year) => parseLimitNotices(LIMIT_NOTICES[year].ike, LIMIT_NOTICES[year].ikze, forYear)

describe('parseLimitNotices', () => {
  it.each([
    [2021, { ike: 15777, ikze: 6310.8, ikzeSelfEmployed: 9466.2 }],
    [2023, { ike: 20805, ikze: 8322, ikzeSelfEmployed: 12483 }],
    [2024, { ike: 23472, ikze: 9388.8, ikzeSelfEmployed: 14083.2 }],
    [2025, { ike: 26019, ikze: 10407.6, ikzeSelfEmployed: 15611.4 }],
  ])('reads the real notices for %i', (year, limits) => {
    expect(parse(year)).toEqual(limits)
  })

  it.each([2026, 2027])('gives the built-in limits for %i', (year) => {
    expect(parse(year)).toEqual(BUILT_IN_LIMITS[year])
  })

  it('takes nothing from a notice for another year', () => {
    expect(parse(2026, 2027)).toBeNull()
  })

  it('takes nothing when the notices are swapped, empty or from different years', () => {
    const { ike, ikze } = LIMIT_NOTICES[2026]
    expect(parseLimitNotices(ikze, ike, 2026)).toBeNull()
    expect(parseLimitNotices('', '', 2026)).toBeNull()
    expect(parseLimitNotices(ike, LIMIT_NOTICES[2025].ikze, 2026)).toBeNull()
  })

  it('takes nothing when a digit is wrong or missing', () => {
    const { ike, ikze } = LIMIT_NOTICES[2026]
    expect(parseLimitNotices(ike.replace('28 260', '23 260'), ikze, 2026)).toBeNull()
    expect(parseLimitNotices(ike.replace('28 260', '2 826'), ikze, 2026)).toBeNull()
    expect(parseLimitNotices(ike, ikze.replace('16 956', '16 356'), 2026)).toBeNull()
  })
})

describe('yearLimit', () => {
  const official = BUILT_IN_LIMITS[2027]
  const own = (limit: number, selfEmployed?: boolean): ContributionTracking =>
    ({ ike: [], ikze: [{ year: 2027, limit }], selfEmployed, updatedAt: '' })

  it('takes the typed limit over the official one', () => {
    expect(yearLimit(own(9000), 'ikze', official, 2027)).toEqual({ limitPLN: 9000, source: 'own' })
  })

  it('treats a typed limit within 1 PLN of the official one as official', () => {
    expect(yearLimit(own(12040), 'ikze', official, 2027)).toEqual({ limitPLN: 12039.6, source: 'official' })
  })

  it('uses the higher IKZE limit for the self-employed, and leaves IKE alone', () => {
    expect(yearLimit(own(0, true), 'ikze', official, 2027)?.limitPLN).toBe(18059.4)
    expect(yearLimit(own(0, true), 'ike', official, 2027)?.limitPLN).toBe(30099)
  })

  it('keeps a typed limit while the official one is unknown, and is undefined without either', () => {
    expect(yearLimit(own(9000), 'ikze', undefined, 2027)).toEqual({ limitPLN: 9000, source: 'own' })
    expect(yearLimit(own(0), 'ikze', undefined, 2027)).toBeUndefined()
  })
})
