import { useEffect, useState } from 'react'
import type { OfficialLimits } from '@/domain/contributionLimits'
import { knownLimits, lookUpLimits } from '@/services/contributionLimits'

export type OfficialLimitsState = {
  limits: OfficialLimits | undefined
  /** `unknown` when the lookup failed, so the limit has to be typed in. */
  status: 'known' | 'looking' | 'unknown'
}

/** The official IKE/IKZE limits for `year`, looked up if they aren't known and `needed`. */
export function useOfficialLimits(year: number, needed = true): OfficialLimitsState {
  const [limits, setLimits] = useState(() => knownLimits(year))
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!needed || limits) return
    let live = true
    void lookUpLimits(year).then((found) => {
      if (!live) return
      setLimits(found)
      setFailed(!found)
    })
    return () => {
      live = false
    }
  }, [year, needed, limits])

  return { limits, status: limits ? 'known' : failed ? 'unknown' : 'looking' }
}
