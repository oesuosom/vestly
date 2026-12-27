/**
 * doneSummary — shared copy builders for the "done" screen of transaction
 * import flows (XTB).
 *
 * Keeps the success messaging consistent across flows:
 *   • a rolled-up lead clause   → "4 transactions imported"
 *   • a per-type detail subtitle → "2 buys · 2 fees"  (only when >1 type)
 *   • a holding clause that names the ticker when a single holding is created,
 *     and falls back to a count otherwise → "BTC holding created" / "2 holdings created"
 */

import { format } from 'date-fns'
import { formatDate, plural } from '@/utils/formatters'

/**
 * Roll a per-type breakdown of imported transactions into a single lead clause
 * plus an optional detail subtitle.
 *
 * @param counts ordered map of singular type noun → count (e.g. { buy: 2, fee: 2 })
 * @returns lead ("4 transactions imported"), and detail ("2 buys · 2 fees") which
 *          is empty unless more than one type was imported.
 */
export function buildImportSummary(counts: Record<string, number>): {
  lead: string
  detail: string
} {
  const entries = Object.entries(counts).filter(([, n]) => n > 0)
  const total = entries.reduce((sum, [, n]) => sum + n, 0)
  const lead = total > 0 ? `${plural(total, 'transaction')} imported` : ''
  const detail =
    entries.length > 1 ? entries.map(([noun, n]) => plural(n, noun)).join(' · ') : ''
  return { lead, detail }
}

/**
 * Join the accumulated clauses into the sentence shown on the done screen,
 * falling back to the no-op message when nothing happened.
 */
export function joinDoneParts(parts: string[]): string {
  return parts.length > 0 ? parts.join('. ') + '.' : 'No changes were made.'
}

/**
 * The success message. When the holdings were checked against the statement's
 * Open Positions, a second line says how many matched and that their prices
 * and categories were updated. When all of them matched, the first line names
 * the account: "Imported 324 transactions into Demo Broker".
 */
export function doneMessage(
  parts: string[],
  summary: { asOf: string; matching: number; allMatch: boolean } | null,
  added: number,
  accountName: string,
): { message: string; detail?: string } {
  if (!summary || summary.matching === 0) return { message: joinDoneParts(parts) }
  const date = formatDate(format(new Date(summary.asOf), 'yyyy-MM-dd'))
  const updated = summary.matching === 1 ? 'Its price and category are updated from it.' : 'Their prices and categories are updated from it.'
  if (summary.allMatch) {
    const lead = `Imported ${added} transaction${added !== 1 ? 's' : ''} into ${accountName}`
    const rest = parts.filter((p) => !/^\d+ transactions? imported$/.test(p))
    const holdings = summary.matching === 1 ? 'Your 1 holding matches' : `All ${summary.matching} holdings match`
    return {
      message: added > 0 ? (rest.length > 0 ? joinDoneParts([lead, ...rest]) : lead) : joinDoneParts(rest),
      detail: `${holdings} XTB’s statement of ${date}. ${updated}`,
    }
  }
  const holdings = summary.matching === 1 ? '1 holding matches' : `${summary.matching} holdings match`
  return { message: joinDoneParts(parts), detail: `${holdings} XTB’s statement of ${date}. ${updated}` }
}

/**
 * Holding clause for the lead line. Names the ticker when exactly one holding
 * was created (and a ticker is known), otherwise gives a count.
 */
export function holdingClause(count: number, ticker?: string): string {
  if (count === 1 && ticker) return `${ticker} holding created`
  return `${plural(count, 'holding')} created`
}

/** What a holdings sync changed. Syncs close holdings; they never delete one. */
export type SyncStats = { updated: number; added: number; closed: number }

/**
 * Lead line for holdings *syncs* (CSV, eMakler) that diff against existing
 * holdings, e.g. "Updated 1, Added 2, Closed 1 holdings in {account}".
 * Distinct from imports: a sync reports a net diff, not what was ingested.
 * `recorded` transactions, which eMakler's order history brings, come first.
 */
export function buildSyncSummary(stats: SyncStats, accountName: string, recorded = 0): string {
  const total = stats.updated + stats.added + stats.closed
  if (recorded > 0) {
    const { lead } = buildImportSummary({ transaction: recorded })
    return joinDoneParts(total > 0 ? [lead, buildSyncSummary(stats, accountName)] : [lead])
  }
  if (total === 0) return 'No changes were made.'
  const parts = [
    stats.updated > 0 && `Updated ${stats.updated}`,
    stats.added > 0 && `Added ${stats.added}`,
    stats.closed > 0 && `Closed ${stats.closed}`,
  ].filter(Boolean)
  return `${parts.join(', ')} holding${total !== 1 ? 's' : ''} in ${accountName}`
}
