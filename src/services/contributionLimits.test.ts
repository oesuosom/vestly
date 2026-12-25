// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LIMIT_NOTICES } from '@/domain/limitNotices.fixture'
import { knownLimits, lookUpLimits } from '@/services/contributionLimits'

// The PDF reader is stood in for: it answers with the text of the notice asked for.
const notice = vi.hoisted(() => ({ text: async (_file: File) => '' }))
vi.mock('@/importers/pdfText', () => ({
  extractPDFLayout: async (file: File) => [{ lines: [{ cross: 0, cells: [{ pos: 0, text: await notice.text(file) }] }], images: [] }],
}))

const title = (account: string, year: number) =>
  `Obwieszczenie Ministra z dnia 10 grudnia ${year - 1} r. w sprawie wysokości kwoty wpłat na indywidualne konto ${account} w roku ${year}`
const LIST = {
  items: [
    { ELI: 'MP/2025/1202', title: title('emerytalne', 2026) },
    { ELI: 'MP/2024/1055', title: title('zabezpieczenia emerytalnego', 2025) },
    { ELI: 'MP/2024/1053', title: title('emerytalne', 2025) },
  ],
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2025-03-01T12:00:00Z') })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  fetchMock = vi.fn(async (url: string) =>
    url.includes('/search?') ? Response.json(LIST) : new Response(url.includes('1053') ? 'ike' : 'ikze'))
  vi.stubGlobal('fetch', fetchMock)
  notice.text = async (file) => LIMIT_NOTICES[2025][(await file.text()) as 'ike' | 'ikze']
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const limits2025 = { ike: 26019, ikze: 10407.6, ikzeSelfEmployed: 15611.4 }

describe('lookUpLimits', () => {
  it('asks nothing for a built-in year', async () => {
    expect((await lookUpLimits(2026))?.ike).toBe(28260)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('looks a year up once, from its own two notices, and saves it', async () => {
    expect(knownLimits(2025)).toBeUndefined()
    const [a, b] = await Promise.all([lookUpLimits(2025), lookUpLimits(2025)])
    expect([a, b]).toEqual([limits2025, limits2025])
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/sejm/eli/acts/search?publisher=MP&title=indywidualne+konto&limit=50',
      '/api/sejm/eli/acts/MP/2024/1053/text.pdf',
      '/api/sejm/eli/acts/MP/2024/1055/text.pdf',
    ])
    expect(knownLimits(2025)).toEqual(limits2025)
    await lookUpLimits(2025)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['the request fails', () => fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))],
    ['the API never answers', () => {
      vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
      fetchMock.mockImplementation((_url: string, init: RequestInit) =>
        new Promise((_, reject) => { if (init.signal?.aborted) reject(init.signal.reason) }))
    }],
    ['the API refuses', () => fetchMock.mockImplementation(async () => new Response('', { status: 503 }))],
    ['a notice is missing', () => fetchMock.mockImplementation(async () => Response.json({ items: LIST.items.slice(0, 2) }))],
    ["a notice can't be read", () => { notice.text = async () => 'nothing like a notice' }],
  ])('gives nothing when %s, and tries again only a day later', async (_, breakIt) => {
    breakIt()
    expect(await lookUpLimits(2025)).toBeUndefined()
    const asked = fetchMock.mock.calls.length
    vi.setSystemTime(new Date('2025-03-02T11:00:00Z'))
    expect(await lookUpLimits(2025)).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(asked)
    vi.setSystemTime(new Date('2025-03-02T13:00:00Z'))
    await lookUpLimits(2025)
    expect(fetchMock.mock.calls.length).toBeGreaterThan(asked)
  })
})
