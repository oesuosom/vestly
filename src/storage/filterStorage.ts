import { FILTER_KEY_PREFIX } from '@/utils/appStorage'

/**
 * Each page's filters, kept for as long as the browser tab is open: they
 * outlive a refresh and a visit to another page, but not the tab. That is why
 * they are in sessionStorage, unlike everything else Vestly saves.
 */
type FilteredPage = 'portfolio' | 'activity'

/** A page's filters as saved. The page checks each one, as its account or instrument may be gone. */
export function loadFilters(page: FilteredPage): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(FILTER_KEY_PREFIX + page) ?? 'null')
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function saveFilters(page: FilteredPage, filters: Record<string, unknown>): void {
  try {
    sessionStorage.setItem(FILTER_KEY_PREFIX + page, JSON.stringify(filters))
  } catch {
    // Storage full or blocked: the filters still work, they just aren't kept
  }
}

/** The saved values of a filter that can still be picked. */
export function savedChoices<T extends string>(saved: unknown, options: readonly T[]): Set<T> {
  return new Set(Array.isArray(saved) ? options.filter((o) => saved.includes(o)) : [])
}
