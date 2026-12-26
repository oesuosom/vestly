import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { DropdownItem, DropdownMenu, DropdownMenuGroup } from '@/components/ui/Dropdown'
import { useEscapeKey } from '@/hooks/useEscapeKey'
import type { FilterPanelState } from '@/hooks/useFilterPanel'
import { useFocusTrap } from '@/hooks/useFocusTrap'
import { z } from '@/utils/tokens'

/** The panel's width (`w-44` in DropdownMenu). */
const WIDTH = 176

type FilterPanelProps<V extends string> = {
  panel: FilterPanelState<V>
  align: 'center' | 'right'
  /** The menu the panel opens on; each entry leads to its list. */
  menu: { view: V; icon: ReactNode; label: string }[]
  /** The list for `panel.view`. */
  children: ReactNode
}

/** A page's filter dropdown: a searchable menu of filters, each opening its list. */
export function FilterPanel<V extends string>({ panel, align, menu, children }: FilterPanelProps<V>) {
  const { open, onClose, anchorEl, returnFocusTo, view, setView, search, setSearch } = panel
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onPointerDown(e: PointerEvent) {
      const target = e.target as Node
      if (!panelRef.current?.contains(target) && !anchorEl?.contains(target)) onClose()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open, anchorEl, onClose])

  // Escape steps back to the menu first, then closes the panel
  useEscapeKey(open, () => (view === 'root' ? onClose() : setView('root')))

  // Portaled to the end of <body>, so without a trap Tab leaves the panel for
  // whatever follows (or precedes) it in the document while it stays open.
  useFocusTrap(panelRef, open, { returnFocusTo })

  if (!open || !anchorEl) return null

  // Measured while rendering the open panel (the anchor is already on screen)
  // rather than stored from an effect, which painted one frame at the previous
  // open's position first.
  const anchor = anchorEl.getBoundingClientRect()
  const left = align === 'right' ? anchor.right - WIDTH : anchor.left + anchor.width / 2 - WIDTH / 2

  return createPortal(
    <div ref={panelRef} style={{ position: 'fixed', top: anchor.bottom + 8, left, zIndex: z.popover }}>
      <DropdownMenu>
        {view !== 'root' ? children : (
          <>
            <DropdownMenuGroup divider>
              <DropdownItem type="search" placeholder="Add filter..." value={search} onChange={setSearch} autoFocus />
            </DropdownMenuGroup>
            <DropdownMenuGroup>
              {menu
                .filter((m) => m.label.toLowerCase().includes(search.toLowerCase()))
                .map((m) => (
                  <DropdownItem key={m.view} type="default" icon={m.icon} label={m.label} showArrow onClick={() => setView(m.view)} />
                ))}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenu>
    </div>,
    document.body,
  )
}
