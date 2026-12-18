import { useEffect, type RefObject } from 'react'

type FocusTrapOptions = {
  /** Gets focus back when the trap deactivates, unless an outside click closed it. */
  returnFocusTo?: RefObject<HTMLElement | null>
  /**
   * For a modal dialog or panel: a press outside it lands on its own backdrop,
   * not on something else the user meant to focus, so focus is returned even
   * when an outside click closed it.
   */
  modal?: boolean
}

type Trap = {
  onKeyDown: (e: KeyboardEvent) => void
  container: HTMLElement | null
  returnFocusTo?: RefObject<HTMLElement | null>
  modal: boolean
}

/** Active traps, oldest first. Only the last one handles Tab. */
const traps: Trap[] = []

function onDocumentKeyDown(e: KeyboardEvent) {
  traps[traps.length - 1]?.onKeyDown(e)
}

/**
 * What a dialog opening now should give focus back to when it closes: the
 * focused element — or, when that is inside a popover (a menu) that closes as
 * the dialog opens, the popover's own trigger, since the menu item is gone by
 * the time the dialog closes. Modal traps are left alone: a dialog opened
 * from another dialog returns to the button in it.
 */
export function focusOpener(): HTMLElement | null {
  let current = document.activeElement
  for (let i = traps.length - 1; i >= 0; i--) {
    const trap = traps[i]
    if (!trap.modal && current && trap.container?.contains(current)) {
      current = trap.returnFocusTo?.current ?? current
    }
  }
  return current instanceof HTMLElement ? current : null
}

const CANDIDATES = [
  'a[href]',
  'area[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'iframe',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]',
].join(',')

/** Elements Tab can land on inside `container`, in DOM (= tab) order. */
function getTabbables(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(CANDIDATES)].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(':disabled') &&
      !el.closest('[inert], [hidden]') &&
      // Not in jsdom; in the browser it also catches display/visibility hiding.
      (typeof el.checkVisibility !== 'function' || el.checkVisibility({ visibilityProperty: true })),
  )
}

/**
 * Keeps keyboard focus inside `ref` while `active`, for portaled popovers that
 * sit at the end of <body>, where Tab would otherwise leave them for whatever
 * comes next in the document.
 *
 * - Tab on the last tabbable wraps to the first, Shift+Tab on the first wraps
 *   to the last; in between, the browser's own order applies.
 * - Focusables are re-queried on every keypress, so views that swap their
 *   content (or a search that filters it) are always current.
 * - If focus is outside the container (e.g. it fell to <body> when the focused
 *   item unmounted, or is still on the trigger) or on the container itself,
 *   Tab / Shift+Tab bring it to the first / last item.
 * - On deactivation, focus returns to `returnFocusTo` — unless the trap was
 *   closed by a pointer press outside it, so a click elsewhere keeps its focus
 *   (`modal` traps return it anyway).
 * - Traps stack like `useEscapeKey`'s layers: only the one activated last
 *   handles Tab, so a dropdown or confirm dialog opened inside a dialog or
 *   panel keeps focus, and the outer trap takes over again when it closes.
 *   One shared `document` listener does the dispatch, since separate
 *   listeners all fire, oldest first, and the outer one would pull focus
 *   back into itself.
 *
 * Escape and outside-click closing stay with the caller.
 */
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  { returnFocusTo, modal = false }: FocusTrapOptions = {},
) {
  useEffect(() => {
    if (!active) return

    // Captured now: by cleanup time an unmounted container's ref is already null.
    const container = ref.current
    const returnTarget = returnFocusTo?.current
    let pressedOutside = false

    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Tab' || e.defaultPrevented) return
      const root = ref.current
      if (!root) return

      const tabbables = getTabbables(root)
      if (tabbables.length === 0) {
        e.preventDefault()
        return
      }
      const first = tabbables[0]
      const last = tabbables[tabbables.length - 1]
      const current = document.activeElement

      // The container itself counts as outside: a dialog that focuses its own
      // (tabindex=-1) panel on open would otherwise let Shift+Tab leave it.
      if (!current || current === root || !root.contains(current)) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      } else if (e.shiftKey && current === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && current === last) {
        e.preventDefault()
        first.focus()
      }
    }

    function onPointerDown(e: PointerEvent) {
      // Presses inside a trap opened on top of this one aren't outside presses
      // that close it.
      if (traps[traps.length - 1] !== trap) return
      pressedOutside = !ref.current?.contains(e.target as Node)
    }

    const trap: Trap = { onKeyDown, container, returnFocusTo, modal }
    traps.push(trap)
    if (traps.length === 1) document.addEventListener('keydown', onDocumentKeyDown)
    // Capture phase: runs before the caller's own outside-click handler closes it.
    document.addEventListener('pointerdown', onPointerDown, true)

    return () => {
      const i = traps.lastIndexOf(trap)
      if (i !== -1) traps.splice(i, 1)
      if (traps.length === 0) document.removeEventListener('keydown', onDocumentKeyDown)
      document.removeEventListener('pointerdown', onPointerDown, true)

      if ((pressedOutside && !modal) || !returnTarget?.isConnected) return
      // Only reclaim focus that was in the container, or that fell to <body>
      // because the focused item unmounted with it.
      const current = document.activeElement
      if (!current || current === document.body || container?.contains(current)) {
        returnTarget.focus()
      }
    }
  }, [ref, active, returnFocusTo, modal])
}
