import { assertProviderOn, type ProviderSettings } from './providers'
import type { DividendCacheEntry } from '@/storage/portfolioStore'
import type { ContributionStatus } from '@/domain/contributions'

export type InsightTopHolding = {
  name: string
  ticker?: string
  category: string
  valuePercent: number
  pnlPercent: number
}

/** A holding's headlines as the Overview insight sends them: titles only, newest first. */
export type InsightNewsEntry = {
  ticker: string
  name: string
  headlines: string[]
}

export type InsightInput = {
  totalValue: number
  delta: number
  deltaPercent: number
  period: string
  currentAllocation: { bonds: number; stocks: number; cash: number; crypto: number }
  unrealizedPnL: number
  realizedPnL: number
  topHoldings: InsightTopHolding[]
  upcomingDividends: DividendCacheEntry[]
  newsHeadlines: InsightNewsEntry[]
}

type ClaudeResponse = {
  stop_reason?: string
  content?: Array<{ type: string; text?: string }>
}

function formatPLN(value: number): string {
  return new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 0 }).format(value) + ' PLN'
}

function formatPct(value: number): string {
  const sign = value >= 0 ? '+' : ''
  return `${sign}${value.toFixed(1)}%`
}

export function buildInsightPrompt(input: InsightInput): string {
  const lines: string[] = []

  const sign = input.delta >= 0 ? '+' : ''
  lines.push(`Portfolio total: ${formatPLN(input.totalValue)}`)
  lines.push(`Change: ${sign}${formatPLN(input.delta)} (${formatPct(input.deltaPercent)}) ${input.period}`)
  lines.push(
    `Allocation: stocks ${input.currentAllocation.stocks.toFixed(0)}%, bonds ${input.currentAllocation.bonds.toFixed(0)}%, crypto ${input.currentAllocation.crypto.toFixed(0)}%, cash ${input.currentAllocation.cash.toFixed(0)}%`
  )
  lines.push(
    `Unrealised P&L: ${input.unrealizedPnL >= 0 ? '+' : ''}${formatPLN(input.unrealizedPnL)} | Realised P&L: ${input.realizedPnL >= 0 ? '+' : ''}${formatPLN(input.realizedPnL)}`
  )

  if (input.topHoldings.length > 0) {
    lines.push('')
    lines.push('Top holdings by weight:')
    for (const h of input.topHoldings) {
      const label = h.ticker ? `${h.name} (${h.ticker}, ${h.category})` : `${h.name} (${h.category})`
      lines.push(`- ${label}: ${h.valuePercent.toFixed(1)}% of portfolio, ${formatPct(h.pnlPercent)} since purchase`)
    }
  }

  if (input.upcomingDividends.length > 0) {
    lines.push('')
    lines.push('Upcoming ex-dividend dates:')
    for (const d of input.upcomingDividends) {
      const est = d.estimatedPLN > 0 ? `, est. ${formatPLN(d.estimatedPLN)}` : ''
      lines.push(`- ${d.name} (${d.ticker}): ${d.exDividendDate} (${d.daysUntil} days)${est}`)
    }
  }

  if (input.newsHeadlines.length > 0) {
    lines.push('')
    lines.push('Recent news headlines:')
    for (const entry of input.newsHeadlines) {
      lines.push(`${entry.name}:`)
      for (const headline of entry.headlines) {
        lines.push(`  • "${headline}"`)
      }
    }
  }

  return lines.join('\n')
}

export type AccountInsightHolding = {
  name: string
  ticker?: string
  category: string
  quantity: number
  valuePLN: number
  returnPLN: number
  returnPercent: number
  allocationPercent: number
}

export type AccountInsightInput = {
  accountName: string
  accountType: string
  totalValuePLN: number
  costBasisPLN: number
  totalReturnPLN: number
  totalReturnPercent: number
  holdings: AccountInsightHolding[]
  /** This year's limit and how much is used, for an IKE or IKZE account with a limit set. */
  contribution?: ContributionStatus
}

function buildAccountInsightPrompt(input: AccountInsightInput): string {
  const topPerformer = input.holdings.reduce<AccountInsightHolding | null>(
    (best, h) => (!best || h.returnPercent > best.returnPercent ? h : best),
    null
  )
  const largestHolding = input.holdings.reduce<AccountInsightHolding | null>(
    (best, h) => (!best || h.allocationPercent > best.allocationPercent ? h : best),
    null
  )

  const accountData: Record<string, unknown> = {
    total_value_pln: Math.round(input.totalValuePLN),
    total_book_cost_pln: Math.round(input.costBasisPLN),
    total_return_pln: Math.round(input.totalReturnPLN),
    total_return_pct: parseFloat(input.totalReturnPercent.toFixed(1)),
    positions: input.holdings.length,
  }

  if (topPerformer) {
    accountData.top_performer = {
      name: topPerformer.ticker ?? topPerformer.name,
      return_pct: parseFloat(topPerformer.returnPercent.toFixed(1)),
    }
  }

  if (largestHolding) {
    accountData.largest_holding = {
      name: largestHolding.ticker ?? largestHolding.name,
      allocation_pct: parseFloat(largestHolding.allocationPercent.toFixed(1)),
    }
  }

  // Limits come from the user's contribution settings for the current year —
  // they change annually per Polish tax law, so nothing is hardcoded here.
  // How much is used is worked out from the accounts, as Settings → Contributions shows it (#117).
  const prefix = input.accountType === 'ike' || input.accountType === 'ikze' ? input.accountType : undefined
  if (prefix && input.contribution) {
    const { limitPLN, contributedPLN } = input.contribution
    accountData[`${prefix}_limit_pln`] = Math.round(limitPLN)
    accountData[`${prefix}_contributed_pln`] = Math.round(contributedPLN)
    accountData[`${prefix}_remaining_pln`] = Math.max(0, Math.round(limitPLN - contributedPLN))
  }

  accountData.holdings = input.holdings.map((h) => ({
    name: h.name,
    ...(h.ticker ? { ticker: h.ticker } : {}),
    category: h.category,
    quantity: h.quantity,
    value_pln: Math.round(h.valuePLN),
    allocation_pct: parseFloat(h.allocationPercent.toFixed(1)),
    return_pln: Math.round(h.returnPLN),
    return_pct: parseFloat(h.returnPercent.toFixed(1)),
  }))

  return [
    `Account type: ${input.accountType.toUpperCase()}`,
    '',
    'Account data:',
    JSON.stringify(accountData, null, 2),
    '',
    'Write a 200–230 character insight summary for this account. Output only the final summary — no reasoning, no character count, no annotations.',
  ].join('\n')
}

const ACCOUNT_INSIGHT_SYSTEM = `You are a financial insight writer for a personal portfolio tracking app. Your job is to write a short, punchy account summary that surfaces the 2–3 most relevant facts about the account right now — the kind of thing a knowledgeable friend would say, not a report generator.

Output rules — non-negotiable:
- Write 2–3 sentences, approximately 35–45 words. If your draft is shorter than 35 words, add another specific fact from the data before responding.
- No greeting. No account name or type label. No bullet points.
- Write in second person ("your", "you have", "you're").
- Lead with the most interesting or actionable fact.
- Embed numbers naturally into sentences — do not list them.
- Output only the final summary. No reasoning, no word count, no annotations of any kind.

What to highlight by account type:

BROKERAGE
- Weekly or monthly portfolio change (PLN + %)
- Top performer and worst performer if notable
- Any dividends received recently

IKE
- Total return since purchase (PLN + %)
- Best performing bond by %
- Mention the remaining annual limit only if ike_remaining_pln is present in the account data — never estimate or infer it from cost basis or total value

IKZE
- Weekly gain/loss (PLN + %)
- Top and worst performing position
- Mention the remaining annual limit only if ikze_remaining_pln is present in the account data — never estimate or infer it from cost basis or total value

CRYPTO
- Biggest mover by % (up or down)
- Total account value in PLN
- Any significant 7-day swing worth flagging

SAVINGS
- Interest earned this month and year-to-date
- Current balance
- Effective rate if it has changed

For Polish government bonds, the ticker encodes maturity: EDOMMYY means it matures in month MM of year 20YY (e.g. EDO0535 → May 2035, EDO0935 → September 2035).

Use markup: wrap positive amounts and percentages in {+X} (e.g. {+329 PLN}, {+40.9%}), negative amounts and percentages in {-X} (e.g. {-14.2%}, {-50 PLN}), ticker and instrument names in [TICKER]. Amounts that are neither a gain nor a loss (the account's value, what was invested, a holding's value) stay plain, with no braces. No financial advice language.`

/** A non-2xx answer from Anthropic, with the reason Anthropic gave. */
export class AnthropicApiError extends Error {
  readonly status: number
  readonly reason: string
  constructor(status: number, reason: string) {
    super(`Claude API error ${status}: ${reason}`)
    this.name = 'AnthropicApiError'
    this.status = status
    this.reason = reason
  }

  static async from(res: Response): Promise<AnthropicApiError> {
    const body = await res.text().catch(() => '')
    let reason = ''
    try {
      reason = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? ''
    } catch {
      // Not JSON (e.g. a proxy error page): no reason to show.
    }
    return new AnthropicApiError(res.status, reason.trim())
  }
}

const KEY_HINT = 'Check the key in Settings → AI Providers, then try again.'

/** What went wrong generating an insight, in plain words for the insight card. */
export function describeInsightError(err: unknown): string {
  if (err instanceof AnthropicApiError) {
    const { status, reason } = err
    if (status === 401) return `Anthropic answered: invalid API key (401). ${KEY_HINT}`
    if (status === 403) return `Anthropic answered: this key isn't allowed to do that (403). ${KEY_HINT}`
    if (status === 429) return 'Anthropic answered: too many requests (429). Wait a minute, then try again.'
    if (status === 529 || status === 503) return `Anthropic answered: it's overloaded right now (${status}). Try again in a few minutes.`
    const said = reason ? reason.replace(/\.$/, '') : 'an unexpected error'
    return `Anthropic answered: ${said} (${status}). Try again, or check Settings → AI Providers.`
  }
  if (err instanceof EmptyAnswerError) return 'Anthropic sent back an empty answer. Try again.'
  if (err instanceof DeclinedError) return 'Anthropic declined to write this insight. Try again later.'
  return "Couldn't reach Anthropic. Check your connection, then try again."
}

class EmptyAnswerError extends Error {
  constructor() {
    super('Empty response from Claude API')
    this.name = 'EmptyAnswerError'
  }
}

/** Anthropic's safety checks turned the request down (stop_reason "refusal"). */
class DeclinedError extends Error {
  constructor() {
    super('Claude API declined the request')
    this.name = 'DeclinedError'
  }
}

const CLAUDE_HEADERS = {
  'anthropic-version': '2023-06-01',
  'anthropic-dangerous-direct-browser-access': 'true',
  'content-type': 'application/json',
}

/** The model behind both insights, named once (#111). */
export const CLAUDE_MODEL = 'claude-haiku-5-5'

type ClaudeMessage = { role: 'user' | 'assistant'; content: string }

/**
 * A Messages API request body. Haiku 5.5 thinks before it answers and that
 * thinking counts toward max_tokens, so the caps leave room for it; low effort
 * keeps it short. It refuses temperature, so none is sent.
 */
function claudeRequestBody(system: string, messages: ClaudeMessage[], maxTokens: number): string {
  return JSON.stringify({
    model: CLAUDE_MODEL,
    max_tokens: maxTokens,
    output_config: { effort: 'low' },
    system,
    messages,
  })
}

/**
 * The answer's text. The reply can start with thinking blocks, so text blocks
 * are picked by type, not position. Undefined when there's no text (e.g. the
 * token cap ran out while thinking).
 */
function answerText(data: ClaudeResponse): string | undefined {
  if (data.stop_reason === 'refusal') throw new DeclinedError()
  const text = (data.content ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('')
    .trim()
  return text || undefined
}

const ACCOUNT_INSIGHT_MAX_TOKENS = 2000
const PORTFOLIO_INSIGHT_MAX_TOKENS = 1000

// Headlines are context, never causes: the prompt has no dates for the news
// or the price moves, and a holding's gain is since purchase, so "fell after
// the downgrade" would be a guess written as fact (#132).
const PORTFOLIO_INSIGHT_INSTRUCTIONS = [
  'You are a personal finance briefing assistant for a Polish investor.',
  'Write exactly 2-3 sentences in English. Be concrete with numbers in PLN.',
  'Mention upcoming dividends if close (under 10 days).',
  'You may mention a recent news headline about a holding as news worth knowing, but never present it as the reason a price moved (no "after", "because of", "driven by" or similar): you are not told when the news came out or when prices moved, and each holding\'s change is since purchase.',
  "Keep a headline's meaning as written, without adding details it doesn't state.",
  'Tone: factual, friendly, conversational — like a trusted dashboard assistant. No financial advice language.',
].join(' ')

export async function generateAccountInsight(input: AccountInsightInput, settings: ProviderSettings): Promise<string> {
  assertProviderOn(settings, 'anthropic')
  const apiKey = settings.claudeApiKey
  const userMessage = buildAccountInsightPrompt(input)

  const res = await fetch('/api/anthropic/v1/messages', {
    method: 'POST',
    headers: { ...CLAUDE_HEADERS, 'x-api-key': apiKey },
    body: claudeRequestBody(ACCOUNT_INSIGHT_SYSTEM, [{ role: 'user', content: userMessage }], ACCOUNT_INSIGHT_MAX_TOKENS),
  })

  if (!res.ok) throw await AnthropicApiError.from(res)

  const text = answerText((await res.json()) as ClaudeResponse)
  if (!text) throw new EmptyAnswerError()

  // If too short (< 30 words), retry once with an explicit nudge
  const wordCount = text.split(/\s+/).length
  if (wordCount < 30) {
    const retryRes = await fetch('/api/anthropic/v1/messages', {
      method: 'POST',
      headers: { ...CLAUDE_HEADERS, 'x-api-key': apiKey },
      body: claudeRequestBody(
        ACCOUNT_INSIGHT_SYSTEM,
        [
          { role: 'user', content: userMessage },
          { role: 'assistant', content: text },
          {
            role: 'user',
            content: `That summary is only ${wordCount} words — too short. Expand it to 35–45 words by adding one more specific fact from the data (e.g. the largest holding's allocation, a maturity date, or the remaining annual limit). Output only the revised summary.`,
          },
        ],
        ACCOUNT_INSIGHT_MAX_TOKENS,
      ),
    })
    if (retryRes.ok) {
      const data = (await retryRes.json()) as ClaudeResponse
      // A declined retry keeps the first summary, as an empty one does.
      const retryText = data.stop_reason === 'refusal' ? undefined : answerText(data)
      if (retryText) return retryText
    }
  }

  return text
}

// Parses markup like {+246 PLN}, {-50 PLN}, [EDO0535] into styled React nodes.
// Returns an array of strings and React elements for inline rendering.
export function parseAccountInsightMarkup(text: string): Array<string | { type: 'positive' | 'negative' | 'ticker'; text: string }> {
  const parts: Array<string | { type: 'positive' | 'negative' | 'ticker'; text: string }> = []
  // Matches {+...}, {-...}, any other {...}, and [...]
  const pattern = /(\{[^}]+\}|\[[^\]]+\])/g
  let last = 0
  let match: RegExpExecArray | null

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(text.slice(last, match.index))
    }
    const token = match[0]
    if (token.startsWith('{+')) {
      parts.push({ type: 'positive', text: token.slice(2, -1) })
    } else if (token.startsWith('{-') || token.startsWith('{−')) {
      // A hyphen or a true minus sign; shown as a hyphen, like the app's own amounts.
      parts.push({ type: 'negative', text: '-' + token.slice(2, -1) })
    } else if (token.startsWith('{')) {
      // Haiku 5.5 sometimes wraps plain amounts too, e.g. {2 000 PLN}: show them plain.
      parts.push(token.slice(1, -1))
    } else {
      parts.push({ type: 'ticker', text: token.slice(1, -1) })
    }
    last = match.index + token.length
  }

  if (last < text.length) {
    parts.push(text.slice(last))
  }

  return parts
}

export async function generateInsight(input: InsightInput, settings: ProviderSettings): Promise<string> {
  assertProviderOn(settings, 'anthropic')
  const apiKey = settings.claudeApiKey
  const userMessage = buildInsightPrompt(input)

  const res = await fetch('/api/anthropic/v1/messages', {
    method: 'POST',
    headers: { ...CLAUDE_HEADERS, 'x-api-key': apiKey },
    body: claudeRequestBody(
      PORTFOLIO_INSIGHT_INSTRUCTIONS,
      [{ role: 'user', content: userMessage }],
      PORTFOLIO_INSIGHT_MAX_TOKENS,
    ),
  })

  if (!res.ok) throw await AnthropicApiError.from(res)

  const text = answerText((await res.json()) as ClaudeResponse)
  if (!text) throw new EmptyAnswerError()
  return text
}
