import type { NewsHeadline } from '@/storage/portfolioStore'
import { localDateOf } from '@/utils/today'

// What's kept per holding, for a news view later (#134): up to 10 headlines
// from the last 30 days, newest first.
export const KEEP_HEADLINES = 10
export const KEEP_DAYS = 30

/** The day `days` days before `now`, as `YYYY-MM-DD` in local time. */
export function daysBefore(now: Date, days: number): string {
  return localDateOf(new Date(now.getTime() - days * 86_400_000).toISOString())
}

/**
 * The headlines to keep from one source's list: from the last 30 days, newest
 * day first (the source's order within a day), at most 10.
 */
export function keepRecent(headlines: NewsHeadline[], now: Date): NewsHeadline[] {
  const oldest = daysBefore(now, KEEP_DAYS)
  return headlines
    .filter((h) => h.date >= oldest)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, KEEP_HEADLINES)
}

/**
 * A link that's safe to open: http or https only, made absolute against
 * `base` (Bankier gives `/wiadomosc/…`). Anything else, like `javascript:`,
 * gives null.
 */
export function safeLink(href: string | null | undefined, base?: string): string | null {
  if (!href) return null
  try {
    const url = new URL(href.trim(), base)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}
