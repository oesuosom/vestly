// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OfficialLimits } from '@/domain/contributionLimits'
import { useOfficialLimits } from '@/hooks/useOfficialLimits'

// 2026 and 2027 are built in, so they are known at once; other years are looked up.
const lookUp = vi.hoisted(() => vi.fn<(year: number) => Promise<OfficialLimits | undefined>>())
vi.mock('@/services/contributionLimits', async (original) => ({
  ...(await original<typeof import('@/services/contributionLimits')>()),
  lookUpLimits: lookUp,
}))

const made = (ike: number): OfficialLimits => ({ ike, ikze: 1, ikzeSelfEmployed: 1.5 })
const showing = (year: number) => renderHook((y: number) => useOfficialLimits(y), { initialProps: year })

beforeEach(() => {
  localStorage.clear()
  lookUp.mockReset()
})
afterEach(cleanup)

describe('useOfficialLimits — the app stays open over New Year', () => {
  it("shows the new year's limits at once when they are built in", () => {
    const { result, rerender } = showing(2026)
    expect(result.current.limits?.ike).toBe(28260)
    rerender(2027)
    expect(result.current).toMatchObject({ status: 'known', limits: { ike: 30099 } })
    expect(lookUp).not.toHaveBeenCalled()
  })

  it("looks them up otherwise, and doesn't show the old year's meanwhile", async () => {
    lookUp.mockResolvedValue(made(33000))
    const { result, rerender } = showing(2027)
    rerender(2028)
    expect(result.current).toEqual({ status: 'looking', limits: undefined })
    await act(async () => {})
    expect(result.current).toEqual({ status: 'known', limits: made(33000) })
  })

  it('starts over after a lookup that failed the year before', async () => {
    lookUp.mockImplementation(async (year) => (year === 2029 ? made(35000) : undefined))
    const { result, rerender } = showing(2028)
    await act(async () => {})
    expect(result.current.status).toBe('unknown')
    rerender(2029)
    expect(result.current.status).toBe('looking')
    await act(async () => {})
    expect(result.current).toEqual({ status: 'known', limits: made(35000) })
  })
})
