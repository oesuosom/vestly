/** Made-up price history for chart tests. */
import { addDays, differenceInDays, format, parseISO } from 'date-fns'
import type { HistoryCoverage } from '@/domain/historyCoverage'
import type { HistoricalPricesCache, Holding, HoldingPricePoint } from '@/types'
import { TEST_NOW } from './builders'

/**
 * Makes daily prices from `start` to the day before `today`: `from` until
 * `moveFrom`, then a straight line to `to`, today's price.
 */
export const dailyPricesUntil = (today: string) =>
  (start: string, from: number, to = from, moveFrom = start): HoldingPricePoint[] => {
    const daysSince = (date: string) => differenceInDays(parseISO(today), parseISO(date))
    const moveDays = daysSince(moveFrom)
    return Array.from({ length: daysSince(start) }, (_, i) => {
      const date = format(addDays(parseISO(start), i), 'yyyy-MM-dd')
      const into = moveDays - daysSince(date)
      return { date, pricePLN: into <= 0 ? from : from + ((to - from) * into) / moveDays }
    })
  }

export type Histories = Record<string, HoldingPricePoint[]>

/** What the chart gets for these prices by holding id; `missing` holdings have none. */
export function priceHistory(histories: Histories, missing: Holding[] = []): { historicalPrices: HistoricalPricesCache; coverage: HistoryCoverage } {
  const series = Object.entries(histories).map(([holdingId, prices]) => ({ holdingId, prices }))
  return {
    historicalPrices: { histories: series, fetchedAt: TEST_NOW, expiresAt: TEST_NOW },
    coverage: {
      historiesMap: new Map(series.filter((h) => !missing.some((m) => m.id === h.holdingId)).map((h) => [h.holdingId, h.prices])),
      missing: missing.map((holding) => ({ holding, off: [] })),
      noHistory: false, allFailed: false, yahooRefused: false, offProviders: [],
    },
  }
}
