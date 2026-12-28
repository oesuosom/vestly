import { useEffect, useMemo, useState } from 'react'
import type { OfficialLimits } from '@/domain/contributionLimits'
import { knownLimits, lookUpLimits } from '@/services/contributionLimits'

export type OfficialLimitsState = {
  limits: OfficialLimits | undefined
  /** `unknown` when the lookup failed, so the limit has to be typed in. */
  status: 'known' | 'looking' | 'unknown'
}

/**
 * The official IKE/IKZE limits for `year`, looked up if they aren't known and
 * `needed`. They follow `year`, which changes while the app stays open over New Year.
 */
export function useOfficialLimits(year: number, needed = true): OfficialLimitsState {
  const known = useMemo(() => knownLimits(year), [year])
  // The last lookup's answer, with the year it was for; no limits when it failed.
  const [answer, setAnswer] = useState<{ year: number; limits: OfficialLimits | undefined }>()
  const answered = answer?.year === year
  const limits = known ?? (answered ? answer.limits : undefined)

  useEffect(() => {
    if (!needed || limits) return
    let live = true
    void lookUpLimits(year).then((found) => {
      if (live) setAnswer({ year, limits: found })
    })
    return () => {
      live = false
    }
  }, [year, needed, limits])

  return { limits, status: limits ? 'known' : answered ? 'unknown' : 'looking' }
}
