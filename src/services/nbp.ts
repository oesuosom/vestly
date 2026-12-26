// ─────────────────────────────────────────
// NBP (National Bank of Poland) Exchange Rate API
//
// Free, no authentication required.
// Note: there are no rates for weekends and holidays, so `latestNBPRate` asks for
// the two weeks up to a day and takes the last one.
// ─────────────────────────────────────────

import { assertProviderOn, type ProviderSettings } from '@/services/providers'

const NBP_BASE = 'https://api.nbp.pl/api/exchangerates/rates/a'

/**
 * Fetch a range of historical exchange rates from NBP in a single call.
 * Returns a Map of effectiveDate → mid rate, sorted ascending.
 *
 * NBP limit: max 367 days per request. For longer ranges this function
 * splits into yearly chunks and merges the results.
 *
 * A chunk NBP has no rates for (404, e.g. only a weekend) adds nothing. Any
 * other failure throws, so a partly loaded range is never taken as complete
 * (#109).
 *
 * @param currency  ISO currency code, e.g. 'USD', 'EUR'
 * @param startDate yyyy-MM-dd
 * @param endDate   yyyy-MM-dd
 * @throws ProviderOffError while NBP is switched off
 * @throws Error when a chunk can't be loaded
 */
export async function getNBPRateRange(
  currency: string,
  startDate: string,
  endDate: string,
  settings: ProviderSettings,
): Promise<Map<string, number>> {
  assertProviderOn(settings, 'nbp')
  type NBPRangeResponse = { rates: { effectiveDate: string; mid: number }[] }

  const result = new Map<string, number>()
  const cur = currency.toLowerCase()

  // Split into ~360-day chunks to stay within NBP's 367-day limit
  let chunkStart = new Date(startDate)
  const end = new Date(endDate)

  while (chunkStart <= end) {
    const chunkEnd = new Date(chunkStart)
    chunkEnd.setDate(chunkEnd.getDate() + 360)
    if (chunkEnd > end) chunkEnd.setTime(end.getTime())

    const from = chunkStart.toISOString().slice(0, 10)
    const to = chunkEnd.toISOString().slice(0, 10)

    const url = `${NBP_BASE}/${cur}/${from}/${to}/?format=json`
    const res = await fetch(url)
    if (res.ok) {
      const data = (await res.json()) as NBPRangeResponse
      for (const rate of data.rates ?? []) {
        result.set(rate.effectiveDate, rate.mid)
      }
    } else if (res.status !== 404) {
      throw new Error(`NBP: HTTP ${res.status} for ${currency} ${from}–${to}`)
    }

    chunkStart = new Date(chunkEnd)
    chunkStart.setDate(chunkStart.getDate() + 1)
  }

  return result
}

/**
 * The rate NBP published on `date`, or on the last day before it that has one
 * (up to 14 days back). Undefined when there is none.
 *
 * @throws ProviderOffError while NBP is switched off
 * @throws Error when the rates can't be loaded
 */
export async function latestNBPRate(currency: string, date: string, settings: ProviderSettings): Promise<number | undefined> {
  const day = date.slice(0, 10)
  const from = new Date(`${day}T00:00:00Z`)
  from.setUTCDate(from.getUTCDate() - 14)
  const rates = await getNBPRateRange(currency, from.toISOString().slice(0, 10), day, settings)
  const latest = [...rates.keys()].sort().at(-1)
  return latest === undefined ? undefined : rates.get(latest)
}

/**
 * Every currency in NBP's table A on `date`, or on the last day before it that
 * has one (no table is published on weekends and holidays): code → mid rate.
 *
 * @throws ProviderOffError while NBP is switched off
 */
export async function getNBPTable(date: string, settings: ProviderSettings): Promise<Map<string, number>> {
  assertProviderOn(settings, 'nbp')
  type NBPTablesResponse = { effectiveDate: string; rates: { code: string; mid: number }[] }[]
  const to = date.slice(0, 10)
  const fromDate = new Date(`${to}T00:00:00Z`)
  fromDate.setUTCDate(fromDate.getUTCDate() - 10)
  const url = `https://api.nbp.pl/api/exchangerates/tables/a/${fromDate.toISOString().slice(0, 10)}/${to}/?format=json`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`NBP: HTTP ${res.status} for table A up to ${to}`)
  const tables = (await res.json()) as NBPTablesResponse
  const latest = [...tables].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate)).at(-1)
  return new Map((latest?.rates ?? []).map((r) => [r.code.toUpperCase(), r.mid]))
}
