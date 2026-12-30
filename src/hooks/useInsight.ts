import { useCallback, useEffect, useRef, useState } from 'react'
import { describeInsightError } from '@/services/claude'
import { isProviderOn, type ProviderSettings } from '@/services/providers'
import { INSIGHT_SETTLE_MS } from '@/hooks/insightNumbers'

type InsightAnswer = { summary: string; cachedAt: string }

/** What a card's insight is about, and how to ask for it. `N` is the numbers it's written for. */
type InsightSource<N> = {
  /** The numbers the page shows now; null when there is nothing to ask about. */
  numbers: N | null
  /** Changes when the numbers do: only then is Claude asked again. */
  changeKey: string
  /** False while the page's numbers may still change; Claude is asked once it's true. */
  ready?: boolean
  /** True when an answer written for `a` still fits `b`. */
  fits: (a: N, b: N) => boolean
  /** True when text written for `shown` may stay, faded, while an answer for `now` is written. */
  keepsOlder?: (shown: N, now: N) => boolean
  /** The saved answer that fits these numbers, if there is one. */
  readSaved: (numbers: N) => InsightAnswer | undefined
  save: (numbers: N, answer: InsightAnswer) => void
  ask: (settings: ProviderSettings) => Promise<string>
}

export type UseInsightResult = {
  /** There is nothing to write about, so Claude isn't asked and older text no longer applies. */
  isEmpty: boolean
  summary: string | null
  isLoading: boolean
  error: string | null
  cachedAt: string | null
  regenerate: () => void
}

/** The text of an AI insight card: the saved answer while it fits, otherwise a new one from Claude. */
export function useInsight<N>(settings: ProviderSettings, source: InsightSource<N>): UseInsightResult {
  const { numbers, changeKey, ready = true } = source
  const [summary, setSummary] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cachedAt, setCachedAt] = useState<string | null>(null)
  const [forceRefresh, setForceRefresh] = useState(false)
  // Bumped when an answer came back for numbers the page no longer shows.
  const [askAgain, setAskAgain] = useState(0)

  // The numbers the running request was asked for, if one is running.
  const askedRef = useRef<N | null>(null)
  // The numbers (and key) of the last request that failed: not asked again on
  // its own, so an error doesn't turn into a paid request on every re-render.
  // Refresh asks again.
  const failedRef = useRef<{ numbers: N; key: string } | null>(null)
  // The numbers the text on the card was written for.
  const shownRef = useRef<N | null>(null)

  // Nothing is sent to Anthropic (or fetched for it) unless AI is on with a key.
  const aiOn = isProviderOn(settings, 'anthropic')

  const settingsRef = useRef(settings)
  // What the page shows now, for a request that finishes to compare against.
  const numbersRef = useRef(numbers)
  useEffect(() => {
    settingsRef.current = settings
    numbersRef.current = numbers
  })

  const regenerate = useCallback(() => {
    setForceRefresh((prev) => !prev)
  }, [])

  useEffect(() => {
    if (!aiOn || numbers === null) {
      // Nothing to ask: don't leave the card loading if this happened mid-request.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsLoading(false)
      return
    }
    const { fits, keepsOlder, readSaved, save, ask } = source
    const key = settings.claudeApiKey

    function show(answer: InsightAnswer, writtenFor: N) {
      shownRef.current = writtenFor
      setSummary(answer.summary)
      setCachedAt(answer.cachedAt)
    }

    if (!forceRefresh) {
      const saved = readSaved(numbers)
      if (saved) {
        // Shows the answer saved in localStorage (an outside system) for these
        // numbers; none of the values set here is a dependency, so this can't loop.
        show(saved, numbers)
        // Still loading if a request for these numbers is running: Refresh
        // asks again over a saved answer, and the card shows that (#113).
        setIsLoading(askedRef.current !== null && fits(askedRef.current, numbers))
        return
      }
    }

    // Text written for other numbers (another range or account, or before
    // prices moved) isn't left next to these, unless the card fades it.
    const shown = shownRef.current
    if (shown !== null && !fits(shown, numbers) && !keepsOlder?.(shown, numbers)) {
      shownRef.current = null
      setSummary(null)
      setCachedAt(null)
    }

    // A request is running: when it finishes, its answer is checked against
    // the numbers then, and asked again if they moved.
    if (askedRef.current !== null) {
      setIsLoading(true)
      return
    }

    const failed = failedRef.current
    if (!forceRefresh && failed && failed.key === key && fits(failed.numbers, numbers)) {
      setIsLoading(false)
      return
    }

    setIsLoading(true)
    if (!ready) return

    async function run(asked: N) {
      try {
        const answer = { summary: await ask(settingsRef.current), cachedAt: new Date().toISOString() }
        // Saved for the numbers it was written for, so it's shown again if the
        // page comes back to them.
        save(asked, answer)
        failedRef.current = null
        // Cleared before the state updates below, so the effect they re-run
        // can ask again straight away.
        askedRef.current = null
        if (numbersRef.current !== null && fits(asked, numbersRef.current)) {
          show(answer, asked)
          setIsLoading(false)
        } else {
          // The page moved on while Claude wrote this: ask for what it shows now.
          setAskAgain((n) => n + 1)
        }
      } catch (err) {
        askedRef.current = null
        failedRef.current = { numbers: asked, key }
        setError(describeInsightError(err))
        setIsLoading(false)
      }
    }

    // The wait covers changes that land a render or two after the first numbers
    // (today's snapshot, a history build that is about to start).
    const timer = setTimeout(() => {
      askedRef.current = numbers
      // Cleared here, not when the request ends: `forceRefresh` is an effect
      // dep, so the reset re-runs this effect, which then hits the in-flight
      // guard above instead of asking again for the same numbers.
      setForceRefresh(false)
      setError(null)
      void run(numbers)
    }, INSIGHT_SETTLE_MS)
    return () => clearTimeout(timer)
  // `source` and its numbers are fresh objects on every render, so listing
  // them would restart this each time; `changeKey` says when they changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiOn, settings.claudeApiKey, changeKey, ready, forceRefresh, askAgain])

  return { isEmpty: numbers === null, summary, isLoading, error, cachedAt, regenerate }
}
