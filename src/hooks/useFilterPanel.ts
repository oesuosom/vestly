import { useCallback, useRef, useState, type RefObject } from 'react'
import { useFilterShortcut } from './useFilterShortcut'

/** What `FilterPanel` needs to know; made by `useFilterPanel`. */
export type FilterPanelState<V extends string> = {
  open: boolean
  onClose: () => void
  /** What the panel is under: the Filter button, or the chip that opened it. */
  anchorEl: HTMLElement | null
  /** Gets focus back on close, whichever element the panel was anchored to. */
  returnFocusTo: RefObject<HTMLButtonElement | null>
  view: V | 'root'
  setView: (view: V | 'root') => void
  search: string
  setSearch: (search: string) => void
}

/** A page's filter panel: its Filter button, chips and "F" shortcut. `V` names its lists. */
export function useFilterPanel<V extends string>({ disabled = false } = {}) {
  const [open, setOpen] = useState(false)
  const [view, setViewState] = useState<V | 'root'>('root')
  const [search, setSearch] = useState('')
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const filterButtonRef = useRef<HTMLButtonElement>(null)

  const setView = useCallback((next: V | 'root') => {
    setViewState(next)
    setSearch('')
  }, [])

  /** The Filter button and "F": always opens on the menu, even if a chip opened it at a list before. */
  const toggleFilter = useCallback(() => {
    if (disabled) return
    setAnchorEl(filterButtonRef.current)
    setView('root')
    setOpen((v) => !v)
  }, [disabled, setView])
  useFilterShortcut(toggleFilter)

  /** Opens at one list, under the chip that was clicked. */
  function openFilterAt(list: V, chip: HTMLElement) {
    setAnchorEl(chip)
    setView(list)
    setOpen(true)
  }

  /** Removes a filter from its chip, then moves focus to the Filter button, since the chip is gone (#57). */
  function removeFilter(clear: () => void) {
    clear()
    filterButtonRef.current?.focus()
  }

  const onClose = useCallback(() => setOpen(false), [])
  const panel: FilterPanelState<V> = { open, onClose, anchorEl, returnFocusTo: filterButtonRef, view, setView, search, setSearch }
  return { panel, filterButtonRef, toggleFilter, openFilterAt, removeFilter }
}
