// ─────────────────────────────────────────
// Official IKE/IKZE limits
//
// The ministry announces each year's limits the autumn before, in Monitor
// Polski. The Polish parliament's ELI API lists the notices (free, no key);
// the amounts are only in their PDFs. Requests carry nothing about the user.
// ─────────────────────────────────────────

import { BUILT_IN_LIMITS, parseLimitNotices, type OfficialLimits } from '@/domain/contributionLimits'
import { getOfficialLimitsCache, saveOfficialLimitsCache } from '@/storage/portfolioStore'

// Proxied through Vite: /api/sejm → https://api.sejm.gov.pl
const ACTS = '/api/sejm/eli/acts'

/** How long a failed lookup waits before it's tried again. */
const RETRY_AFTER_MS = 24 * 60 * 60 * 1000

/** The API can take 20 s to send a PDF; past this it counts as failed. */
const TIMEOUT_MS = 60 * 1000

type Act = { ELI: string; title: string }

/** The limits for `year` if they need no request: built in, or looked up before. */
export function knownLimits(year: number): OfficialLimits | undefined {
  return BUILT_IN_LIMITS[year] ?? getOfficialLimitsCache().years[year]
}

async function noticeText(acts: Act[], account: string, year: number): Promise<string> {
  const act = acts.find((a) => a.title.endsWith(` na indywidualne konto ${account} w roku ${year}`))
  if (!act || !/^MP\/\d{4}\/\d+$/.test(act.ELI)) throw new Error(`no notice for "${account}" in ${year}`)
  const res = await fetch(`${ACTS}/${act.ELI}/text.pdf`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${act.ELI}`)
  // On demand: it brings pdf.js, needed only for a year that isn't built in.
  const { extractPDFLayout } = await import('@/importers/pdfText')
  const pages = await extractPDFLayout(new File([await res.blob()], 'notice.pdf'))
  return pages.flatMap((p) => p.lines.map((l) => l.cells.map((c) => c.text).join(' '))).join(' ')
}

async function fetchLimits(year: number): Promise<OfficialLimits> {
  const query = new URLSearchParams({ publisher: 'MP', title: 'indywidualne konto', limit: '50' })
  const res = await fetch(`${ACTS}/search?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`HTTP ${res.status} for the list of notices`)
  const acts = ((await res.json()) as { items?: Act[] }).items ?? []
  const [ike, ikze] = await Promise.all([
    noticeText(acts, 'emerytalne', year),
    noticeText(acts, 'zabezpieczenia emerytalnego', year),
  ])
  const limits = parseLimitNotices(ike, ikze, year)
  if (!limits) throw new Error(`couldn't read the amounts for ${year}`)
  return limits
}

const running = new Map<number, Promise<OfficialLimits | undefined>>()

/**
 * The limits for `year`, asking the API only when they aren't known. An answer
 * is saved for good; after a failure it isn't asked again for a day. Never
 * rejects: undefined means they have to be typed in.
 */
export function lookUpLimits(year: number): Promise<OfficialLimits | undefined> {
  const known = knownLimits(year)
  if (known) return Promise.resolve(known)
  const failedAt = getOfficialLimitsCache().failedAt[year]
  if (failedAt && Date.now() - Date.parse(failedAt) < RETRY_AFTER_MS) return Promise.resolve(undefined)

  const pending = running.get(year)
  if (pending) return pending
  const lookup = fetchLimits(year)
    .then((limits) => {
      const { years, failedAt } = getOfficialLimitsCache()
      saveOfficialLimitsCache({ years: { ...years, [year]: limits }, failedAt })
      return limits
    })
    .catch((err: unknown) => {
      console.warn(`[contributions] No official IKE/IKZE limits for ${year}:`, err)
      const { years, failedAt } = getOfficialLimitsCache()
      saveOfficialLimitsCache({ years, failedAt: { ...failedAt, [year]: new Date().toISOString() } })
      return undefined
    })
    .finally(() => running.delete(year))
  running.set(year, lookup)
  return lookup
}
