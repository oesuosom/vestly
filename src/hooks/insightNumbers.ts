/** A move smaller than this share of the total doesn't ask Claude again. */
const SMALL_MOVE = 0.01

/** How long the numbers must stay put before Claude is asked, so only the last ones are sent. */
export const INSIGHT_SETTLE_MS = 600

/** The amounts an insight quotes: a total, and the change or return next to it. */
type Amounts = { totalValue: number; change: number }

/** True when the total and the change each moved by no more than 1% of the total. */
export function isSmallMove(a: Amounts, b: Amounts): boolean {
  const slack = Math.max(Math.abs(a.totalValue), Math.abs(b.totalValue)) * SMALL_MOVE
  return Math.abs(a.totalValue - b.totalValue) <= slack && Math.abs(a.change - b.change) <= slack
}
