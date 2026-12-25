import type { ContributionTracking } from '@/types'
import type { ContributionAccountType } from '@/domain/contributions'

/** The official yearly limits, in PLN. IKZE's is higher for the self-employed. */
export type OfficialLimits = { ike: number; ikze: number; ikzeSelfEmployed: number }

/**
 * Limits that ship with Vestly, from the ministry's notices in Monitor Polski:
 * 2026 from M.P. 2025 poz. 1202 (IKE) and 1156 (IKZE), 2027 from M.P. 2026
 * poz. 1081 and 1062. Other years are looked up (services/contributionLimits.ts).
 */
export const BUILT_IN_LIMITS: Readonly<Record<number, OfficialLimits>> = {
  2026: { ike: 28260, ikze: 11304, ikzeSelfEmployed: 16956 },
  2027: { ike: 30099, ikze: 12039.6, ikzeSelfEmployed: 18059.4 },
}

/** The official limit for one account type, or undefined while the year's limits aren't known. */
export function officialLimit(
  official: OfficialLimits | undefined,
  type: ContributionAccountType,
  selfEmployed = false,
): number | undefined {
  if (!official) return undefined
  if (type === 'ike') return official.ike
  return selfEmployed ? official.ikzeSelfEmployed : official.ikze
}

/** Within 1 PLN, so 12 039 or 12 040 typed for 12 039,60 still counts as the official limit. */
export function isSameLimit(a: number, b: number): boolean {
  return Math.abs(a - b) < 1
}

export type YearLimit = {
  limitPLN: number
  /** `own` when it was typed in and differs from the official one. */
  source: 'official' | 'own'
}

/**
 * The limit that applies in `year`: the one typed in, if any, else the
 * official one. A typed limit that matches the official one counts as
 * official. Undefined when nothing is typed and the official one isn't known.
 */
export function yearLimit(
  contributions: ContributionTracking,
  type: ContributionAccountType,
  official: OfficialLimits | undefined,
  year: number,
): YearLimit | undefined {
  const typed = contributions[type].find((e) => e.year === year)?.limit ?? 0
  const known = officialLimit(official, type, contributions.selfEmployed)
  if (typed > 0 && (known === undefined || !isSameLimit(typed, known))) return { limitPLN: typed, source: 'own' }
  return known === undefined ? undefined : { limitPLN: known, source: 'official' }
}

/** Notice text on one line: no-break spaces made plain, words split at a line's end joined. */
function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/(\p{L})- (?=\p{L})/gu, '$1')
}

/** The one amount `pattern` captures, e.g. "12 039,60"; null when there is none or more than one. */
function onlyAmount(text: string, pattern: RegExp): number | null {
  const found = [...text.matchAll(pattern)]
  if (found.length !== 1) return null
  return Number(found[0][1].replace(/ /g, '').replace(',', '.'))
}

const AMOUNT = String.raw`(\d{1,3}(?: ?\d{3})*(?:,\d{2})?) zł`

/**
 * Read a year's limits from the text of its two notices, IKE's and IKZE's.
 *
 * Null unless each amount is stated once, for that account type and year, and
 * the three fit together the way the law sets them: from the forecast average
 * wage, 3 times for IKE, 1.2 for IKZE and 1.8 for the self-employed. A misread
 * digit breaks that, so a wrong limit is never taken.
 */
export function parseLimitNotices(ikeText: string, ikzeText: string, year: number): OfficialLimits | null {
  const upToAmount = String.raw`[^;]*? w roku ${year} wynosi ${AMOUNT}`
  const ike = onlyAmount(cleanText(ikeText), new RegExp(`na indywidualne konto emerytalne${upToAmount}`, 'g'))
  const ikzeClean = cleanText(ikzeText)
  const ikzeStart = 'na indywidualne konto zabezpieczenia emerytalnego, o której mowa w art\\. 13a ust\\. '
  const ikze = onlyAmount(ikzeClean, new RegExp(`${ikzeStart}1 ${upToAmount}`, 'g'))
  const ikzeSelfEmployed = onlyAmount(ikzeClean, new RegExp(`${ikzeStart}1a ${upToAmount}`, 'g'))
  if (!ike || !ikze || !ikzeSelfEmployed) return null
  if (!isSameLimit(ikze, ike * 0.4) || !isSameLimit(ikzeSelfEmployed, ike * 0.6)) return null
  return { ike, ikze, ikzeSelfEmployed }
}
