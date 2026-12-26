import { useEffect, useMemo, useState, type RefObject } from 'react'
import { focusOpener, useFocusTrap } from './useFocusTrap'

/**
 * Keyboard focus for a modal dialog or panel: moves into `panelRef` when it
 * opens, stays inside while it's open, and returns on close to what had focus
 * before (a menu item's menu button, since the item closes with its menu).
 *
 * The panel itself takes focus, unless a field inside already did, so a screen
 * reader announces the dialog by its title and no focus ring lights up on the
 * first control. It needs `tabIndex={-1}`.
 */
export function useDialogFocus(panelRef: RefObject<HTMLElement | null>, isOpen: boolean) {
  // Read during render, on the render that opens it: by the time an effect
  // runs, a field with autoFocus inside (Close position's amount) has already
  // taken focus.
  const [opener, setOpener] = useState<HTMLElement | null>(null)
  const [wasOpen, setWasOpen] = useState(false)
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen)
    if (isOpen) setOpener(focusOpener())
  }
  const openerRef = useMemo(() => ({ current: opener }), [opener])

  useEffect(() => {
    if (!isOpen) return
    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) panel.focus()
  }, [isOpen, panelRef])

  // Portalled to the end of <body>, so without a trap Tab walks the page
  // behind the open dialog.
  useFocusTrap(panelRef, isOpen, { returnFocusTo: openerRef, modal: true })
}
