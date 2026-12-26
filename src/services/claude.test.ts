import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AnthropicApiError,
  describeInsightError,
  generateAccountInsight,
  generateInsight,
  parseAccountInsightMarkup,
  type AccountInsightInput,
  type InsightInput,
} from '@/services/claude'
import { ProviderOffError, type ProviderSettings } from '@/services/providers'

describe('describeInsightError', () => {
  it('puts common Anthropic answers in plain words', () => {
    expect(describeInsightError(new AnthropicApiError(401, 'invalid x-api-key'))).toBe(
      'Anthropic answered: invalid API key (401). Check the key in Settings → AI Providers, then try again.',
    )
    expect(describeInsightError(new AnthropicApiError(429, ''))).toBe(
      'Anthropic answered: too many requests (429). Wait a minute, then try again.',
    )
  })

  it("passes on Anthropic's own reason for anything else", () => {
    expect(describeInsightError(new AnthropicApiError(400, 'Your credit balance is too low.'))).toBe(
      'Anthropic answered: Your credit balance is too low (400). Try again, or check Settings → AI Providers.',
    )
  })

  it('reads a failed request as a connection problem', () => {
    expect(describeInsightError(new TypeError('Failed to fetch'))).toBe(
      "Couldn't reach Anthropic. Check your connection, then try again.",
    )
  })
})

// ── Requests to Claude Haiku 5.5 (#111) ──

const settings: ProviderSettings = {
  anthropicEnabled: true,
  claudeApiKey: 'sk-fake',
  priceProvider: { id: 'eodhd', apiKey: '', enabled: false },
  exchangeRateProvider: { id: 'yahoo', enabled: false },
  nbpEnabled: false,
  coinGeckoEnabled: false,
  coinGeckoApiKey: '',
}

const insightInput: InsightInput = {
  totalValue: 1000, delta: 10, deltaPercent: 1, period: 'since 1 Jan 2026',
  currentAllocation: { bonds: 0, stocks: 100, cash: 0, crypto: 0 },
  unrealizedPnL: 100, realizedPnL: 0, topHoldings: [], upcomingDividends: [], newsHeadlines: [],
}

const accountInput: AccountInsightInput = {
  accountType: 'brokerage', totalValuePLN: 1000, costBasisPLN: 900,
  totalReturnPLN: 100, totalReturnPercent: 11, holdings: [],
}

const LONG_ANSWER =
  'Your Test Broker account is worth {+1 000 PLN}, up {+11%} on what you paid. ' +
  'Everything sits in stocks, so a single market move shows straight away in the total. ' +
  'Nothing stands out among the holdings yet, and there is no annual limit to track here.'

/** A reply as Haiku 5.5 sends it: a thinking block (text omitted) before the answer. */
function reply(text: string | null, stopReason = 'end_turn'): Response {
  const content: Array<Record<string, unknown>> = [{ type: 'thinking', thinking: '', signature: 'sig' }]
  if (text !== null) content.push({ type: 'text', text })
  return new Response(JSON.stringify({ stop_reason: stopReason, content }), { status: 200 })
}

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const sentBodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init.body)))

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Claude requests', () => {
  it('are never sent while Anthropic is off, even with a key saved', async () => {
    const off = { ...settings, anthropicEnabled: false }
    await expect(generateInsight(insightInput, off)).rejects.toThrow(ProviderOffError)
    await expect(generateAccountInsight(accountInput, off)).rejects.toThrow(ProviderOffError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('ask Haiku 5.5 at low effort, with room to think and no temperature', async () => {
    fetchMock.mockResolvedValueOnce(reply('Up 1% this month.'))
    fetchMock.mockResolvedValueOnce(reply(LONG_ANSWER))
    await generateInsight(insightInput, settings)
    await generateAccountInsight(accountInput, settings)

    for (const body of sentBodies()) {
      expect(body.model).toBe('claude-haiku-5-5')
      expect(body.output_config).toEqual({ effort: 'low' })
      expect(body).not.toHaveProperty('temperature')
      expect(body).not.toHaveProperty('thinking')
      expect(body.max_tokens).toBeGreaterThanOrEqual(1000)
    }
  })

  it('tell the Overview insight that headlines are context, never the cause of a move (#132)', async () => {
    fetchMock.mockResolvedValueOnce(reply('Up 1% this month.'))
    await generateInsight(insightInput, settings)
    const { system } = sentBodies()[0]

    expect(system).not.toMatch(/explain why/i)
    expect(system).toContain('never present it as the reason a price moved')
    expect(system).toContain('you are not told when the news came out or when prices moved')
    expect(system).toContain("Keep a headline's meaning as written")
  })

  it('read the answer after the thinking block', async () => {
    fetchMock.mockResolvedValueOnce(reply('  Up 1% this month.  '))
    await expect(generateInsight(insightInput, settings)).resolves.toBe('Up 1% this month.')

    fetchMock.mockResolvedValueOnce(reply(LONG_ANSWER))
    await expect(generateAccountInsight(accountInput, settings)).resolves.toBe(LONG_ANSWER)
  })

  it('call a reply with only thinking an empty answer', async () => {
    fetchMock.mockResolvedValueOnce(reply(null, 'max_tokens'))
    const err = await generateInsight(insightInput, settings).catch((e: unknown) => e)
    expect(describeInsightError(err)).toBe('Anthropic sent back an empty answer. Try again.')
  })

  it('say so in plain words when Anthropic declines', async () => {
    fetchMock.mockResolvedValueOnce(reply(null, 'refusal'))
    const err = await generateAccountInsight(accountInput, settings).catch((e: unknown) => e)
    expect(describeInsightError(err)).toBe('Anthropic declined to write this insight. Try again later.')
  })

  it('retry a short account insight once, ending on a user turn', async () => {
    fetchMock.mockResolvedValueOnce(reply('Worth 1 000 PLN.'))
    fetchMock.mockResolvedValueOnce(reply(LONG_ANSWER))
    await expect(generateAccountInsight(accountInput, settings)).resolves.toBe(LONG_ANSWER)

    const retry = sentBodies()[1]
    expect(retry.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(retry.messages[1].content).toBe('Worth 1 000 PLN.')
  })

  it("send an IKE account's limit, the amount used and what's left", async () => {
    fetchMock.mockImplementation(async () => reply(LONG_ANSWER))
    const ike = { ...accountInput, accountType: 'ike' }
    await generateAccountInsight({ ...ike, contribution: { limitPLN: 20000, contributedPLN: 2500 } }, settings)
    await generateAccountInsight({ ...ike, contribution: { limitPLN: 20000, contributedPLN: 21000 } }, settings)

    const data = sentBodies().map((b) => JSON.parse(b.messages[0].content.match(/\{[\s\S]*\}/)[0]))
    expect(data[0]).toMatchObject({ ike_limit_pln: 20000, ike_contributed_pln: 2500, ike_remaining_pln: 17500 })
    expect(data[1]).toMatchObject({ ike_contributed_pln: 21000, ike_remaining_pln: 0 }) // over the limit
    expect(data[0]).not.toHaveProperty('ikze_limit_pln')
  })

  it('send no limit for an account that is not IKE or IKZE', async () => {
    fetchMock.mockImplementation(async () => reply(LONG_ANSWER))
    await generateAccountInsight({ ...accountInput, contribution: { limitPLN: 20000, contributedPLN: 2500 } }, settings)
    expect(sentBodies()[0].messages[0].content).not.toMatch(/_limit_pln/)
  })

  it('keep the first account insight when the retry is declined', async () => {
    fetchMock.mockResolvedValueOnce(reply('Worth 1 000 PLN.'))
    fetchMock.mockResolvedValueOnce(reply(null, 'refusal'))
    await expect(generateAccountInsight(accountInput, settings)).resolves.toBe('Worth 1 000 PLN.')
  })
})

describe('parseAccountInsightMarkup', () => {
  it('colours gains and losses and marks tickers', () => {
    expect(parseAccountInsightMarkup('Up {+40 PLN} ({+4.0%}), [ABC] down {-1.5%}.')).toEqual([
      'Up ',
      { type: 'positive', text: '40 PLN' },
      ' (',
      { type: 'positive', text: '4.0%' },
      '), ',
      { type: 'ticker', text: 'ABC' },
      ' down ',
      { type: 'negative', text: '-1.5%' },
      '.',
    ])
  })

  it('shows plain amounts in braces without the braces', () => {
    const parts = parseAccountInsightMarkup('Worth {1 000 PLN} against {900 PLN} invested.')
    expect(parts.join('')).toBe('Worth 1 000 PLN against 900 PLN invested.')
    expect(parts.every((p) => typeof p === 'string')).toBe(true)
  })

  it('reads a true minus sign as a loss', () => {
    expect(parseAccountInsightMarkup('{\u22125 PLN}')).toEqual([{ type: 'negative', text: '-5 PLN' }])
  })
})
