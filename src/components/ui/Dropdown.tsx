import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TriangleRightBold, Check, ChevronDownSmall, MagnifyingGlass } from '@/generated/icons'
import { Checkbox } from './Checkbox'
import { RadioButton } from './RadioButton'
import { z } from '@/utils/tokens'
import { useEscapeKey } from '@/hooks/useEscapeKey'
import { useFocusTrap } from '@/hooks/useFocusTrap'

// ─────────────────────────────────────────
// DropdownItem
// ─────────────────────────────────────────

type DropdownItemDefaultProps = {
  type: 'default'
  icon: ReactNode
  label: string
  showArrow?: boolean
  disabled?: boolean
  onClick?: () => void
}

type DropdownItemCheckboxProps = {
  type: 'checkbox'
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (v: boolean) => void
}

type DropdownItemRadioProps = {
  type: 'radio'
  label: string
  checked: boolean
  disabled?: boolean
  onChange: () => void
  name?: string
  value?: string
}

type DropdownItemSearchProps = {
  type: 'search'
  placeholder?: string
  value: string
  onChange: (v: string) => void
  autoFocus?: boolean
}

export type DropdownItemProps =
  | DropdownItemDefaultProps
  | DropdownItemCheckboxProps
  | DropdownItemRadioProps
  | DropdownItemSearchProps

export function DropdownItem(props: DropdownItemProps) {
  if (props.type === 'search') {
    return (
      <div className="flex items-center gap-2 h-8 px-2">
        <input
          type="text"
          value={props.value}
          onChange={e => props.onChange(e.target.value)}
          placeholder={props.placeholder ?? 'Search...'}
          autoFocus={props.autoFocus}
          className="flex-1 min-w-0 text-sm bg-transparent outline-none text-foregroundMuted placeholder:text-foregroundMuted tracking-[-0.35px]"
        />
        <MagnifyingGlass size={16} className="shrink-0 text-foregroundMuted" />
      </div>
    )
  }

  if (props.type === 'checkbox') {
    return (
      <div
        className={`flex items-center h-8 px-2 rounded-md hover:bg-muted cursor-pointer ${props.disabled ? 'opacity-50 pointer-events-none' : ''}`}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); props.onChange(!props.checked) } }}
      >
        <Checkbox
          checked={props.checked}
          onChange={props.onChange}
          label={props.label}
          disabled={props.disabled}
          className="w-full"
        />
      </div>
    )
  }

  if (props.type === 'radio') {
    return (
      <div
        className={`flex items-center h-8 px-2 rounded-md hover:bg-muted cursor-pointer ${props.disabled ? 'opacity-50 pointer-events-none' : ''}`}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); props.onChange() } }}
      >
        <RadioButton
          checked={props.checked}
          onChange={props.onChange}
          label={props.label}
          disabled={props.disabled}
          name={props.name}
          value={props.value}
          className="w-full"
        />
      </div>
    )
  }

  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onClick}
      className={`group flex items-center gap-2 h-8 w-full px-2 rounded-md text-left hover:bg-muted cursor-pointer ${props.disabled ? 'opacity-50 pointer-events-none' : ''}`}
    >
      <span className="shrink-0 size-4 flex items-center justify-center text-foregroundMuted group-hover:text-foreground transition-colors">
        {props.icon}
      </span>
      <span className="flex-1 min-w-0 text-sm text-foreground tracking-[-0.35px]">{props.label}</span>
      {props.showArrow && <TriangleRightBold size={16} className="shrink-0 text-accent" />}
    </button>
  )
}

// ─────────────────────────────────────────
// DropdownMenuGroup
// ─────────────────────────────────────────

type DropdownMenuGroupProps = {
  children: ReactNode
  divider?: boolean
}

export function DropdownMenuGroup({ children, divider }: DropdownMenuGroupProps) {
  return (
    <div className={`p-1 flex flex-col gap-0.5 w-full${divider ? ' border-b border-borderLight' : ''}`}>
      {children}
    </div>
  )
}

// ─────────────────────────────────────────
// DropdownMenu
// ─────────────────────────────────────────

type DropdownMenuProps = {
  children: ReactNode
  className?: string
}

export function DropdownMenu({ children, className = '' }: DropdownMenuProps) {
  return (
    <div className={`bg-surface border border-borderLight rounded-xl shadow-sm flex flex-col w-44 ${className}`}>
      {children}
    </div>
  )
}

// ─────────────────────────────────────────
// DropdownPopover
// ─────────────────────────────────────────

/** Gap between the anchor and the panel, and the panel's minimum distance from the viewport edge. */
const POPOVER_GAP = 4
const VIEWPORT_MARGIN = 8

type DropdownPopoverProps = {
  open: boolean
  onClose: () => void
  /** The trigger. The panel lines up with its right edge, and focus returns to it on close. */
  anchorRef: RefObject<HTMLElement | null>
  children: ReactNode
}

/**
 * A menu panel anchored to a trigger and rendered in a portal on <body>, so an
 * `overflow: hidden` ancestor (a rounded table container, say) can't clip it.
 *
 * - Opens below the trigger, right-aligned to it; flips above only when there
 *   isn't room below and there is above. Kept inside the viewport sideways.
 * - Follows the trigger when any ancestor scrolls or the window resizes.
 * - Escape closes it (topmost layer only) and focus returns to the trigger;
 *   a pointer press outside both closes it without moving focus.
 * - Tab is trapped in the panel while it is open, as in the other portalled popovers.
 *
 * React events still bubble from the portal to the trigger's ancestors, so a
 * click inside reaches e.g. a row's onClick unless something stops it.
 */
export function DropdownPopover({ open, onClose, anchorRef, children }: DropdownPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    if (!open) return
    function place() {
      const anchor = anchorRef.current
      const panel = panelRef.current
      if (!anchor || !panel) return
      const a = anchor.getBoundingClientRect()
      const { width, height } = panel.getBoundingClientRect()
      const vw = document.documentElement.clientWidth || window.innerWidth
      const vh = window.innerHeight

      const below = a.bottom + POPOVER_GAP
      const above = a.top - POPOVER_GAP - height
      const fitsBelow = below + height <= vh - VIEWPORT_MARGIN
      const fitsAbove = above >= VIEWPORT_MARGIN
      const top = !fitsBelow && fitsAbove ? above : below

      const maxLeft = vw - VIEWPORT_MARGIN - width
      const left = Math.max(VIEWPORT_MARGIN, Math.min(a.right - width, maxLeft))
      setPos({ top, left })
    }
    place()
    // Capture phase: catches scrolling in any ancestor, not just the window.
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, anchorRef])

  useEffect(() => {
    if (!open) return
    function onPointerDown(e: PointerEvent) {
      const target = e.target as Node
      if (!anchorRef.current?.contains(target) && !panelRef.current?.contains(target)) onClose()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open, anchorRef, onClose])

  useEscapeKey(open, onClose)
  useFocusTrap(panelRef, open, { returnFocusTo: anchorRef })

  if (!open) return null

  return createPortal(
    <div
      ref={panelRef}
      data-dropdown-popover=""
      style={{
        position: 'fixed',
        top: pos?.top ?? 0,
        left: pos?.left ?? 0,
        zIndex: z.popover,
        // Measured before it is shown: the first layout pass places it at 0,0.
        visibility: pos ? undefined : 'hidden',
      }}
    >
      {children}
    </div>,
    document.body,
  )
}

export type DropdownOption = { value: string; label: string }

type DropdownProps = {
  options: DropdownOption[]
  value: string
  onChange: (value: string) => void
  /** Optional form label rendered above the trigger */
  label?: string
  /** Optional error message rendered below the trigger */
  error?: string
  /** Extra classes applied to the trigger button */
  className?: string
  /**
   * 'sm' (default) — px-3 py-2 text-sm, matches filter bar & form fields
   * 'xs' — px-2 py-1 text-xs, for compact table-cell selects
   */
  size?: 'sm' | 'xs'
  /**
   * 'default' — bordered, self-contained trigger.
   * 'cell' — borderless trigger that fills its table cell (the whole cell acts
   *   as the select). The cell supplies the border/height; the panel must be
   *   portalled to escape the table's overflow clip.
   */
  variant?: 'default' | 'cell'
  /** Text shown (in accent colour) when `value` is empty. */
  placeholder?: string
  /**
   * When true the trigger shows border-accent / text-accent to signal an
   * active (non-default) selection, i.e. something other than the default is
   * chosen. Callers own the comparison; this only styles the trigger.
   */
  active?: boolean
  /**
   * Render the panel via a React portal into document.body with fixed
   * positioning. Required for selects inside overflow:hidden containers
   * (e.g. import-preview table cells) so the panel is not clipped.
   */
  portal?: boolean
  /** Shown in the trigger between the value and the chevron (e.g. a small badge). */
  adornment?: ReactNode
  /**
   * A group shown above the options, separated by the menu's divider. Given
   * `close` so an action in it can close the menu.
   */
  header?: (close: () => void) => ReactNode
}

export function Dropdown({
  options,
  value,
  onChange,
  label,
  error,
  className = '',
  size = 'sm',
  active = false,
  portal = false,
  variant = 'default',
  placeholder,
  adornment,
  header,
}: DropdownProps) {
  const [open, setOpen] = useState(false)
  const [fixedPos, setFixedPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null)

  const wrapperRef = useRef<HTMLDivElement>(null)
  const buttonRef  = useRef<HTMLButtonElement>(null)
  const panelRef   = useRef<HTMLDivElement>(null)

  // Close when clicking outside both the trigger and the (possibly portalled) panel
  useEffect(() => {
    if (!open) return
    function onPointerDown(e: PointerEvent) {
      const target = e.target as Node
      if (
        !(wrapperRef.current?.contains(target)) &&
        !(panelRef.current?.contains(target))
      ) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  // Close on Escape — only while topmost, so one inside a modal leaves the modal open
  useEscapeKey(open, () => setOpen(false))

  // A portalled panel sits at the end of <body>, so without a trap Tab would
  // walk the rest of the form (or page) behind it while it stays open. From
  // the trigger, Tab / Shift+Tab step into the first / last option.
  useFocusTrap(panelRef, open, { returnFocusTo: buttonRef })

  // Below the trigger, or above when the panel only fits there. One too long
  // for either side takes the roomier one and scrolls inside. Follows the
  // trigger when anything around it scrolls or the window resizes.
  useLayoutEffect(() => {
    if (!open || !portal) return
    function place() {
      const button = buttonRef.current
      const panel = panelRef.current
      if (!button || !panel) return
      const r = button.getBoundingClientRect()
      // Where a panel below starts and one above ends: at the trigger, or at the
      // window's edge while the trigger is scrolled past it.
      const lowest = window.innerHeight - VIEWPORT_MARGIN
      const belowTop = Math.max(VIEWPORT_MARGIN, r.bottom + POPOVER_GAP)
      const aboveBottom = Math.min(lowest, r.top - POPOVER_GAP)
      const below = lowest - belowTop
      const above = aboveBottom - VIEWPORT_MARGIN
      // The panel's full height, its 1px borders included, whatever limits it now.
      const height = panel.scrollHeight + panel.offsetHeight - panel.clientHeight
      const goesBelow = height <= below || below >= above
      const maxHeight = Math.max(0, goesBelow ? below : above)
      // The cell variant's panel sits 8px narrower than the cell (4px inset each side).
      const inset = variant === 'cell' ? 4 : 0
      setFixedPos({
        top: goesBelow ? belowTop : aboveBottom - Math.min(height, maxHeight),
        left: r.left + inset,
        width: r.width - inset * 2,
        maxHeight,
      })
    }
    place()
    // Capture phase: catches scrolling in any ancestor, not just the window.
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, portal, variant])

  const selectedLabel = options.find(o => o.value === value)?.label ?? ''
  const cell = variant === 'cell'
  const sm = size === 'sm'
  // Panel item sizing: the cell variant uses the roomier `sm` rhythm.
  const panelSm = sm || cell

  const borderCls = open
    ? 'border-foreground'
    : active
      ? 'border-accent'
      : 'border-borderControl'

  const triggerCls = cell
    ? [
        'group flex items-center gap-1.5 w-full h-full px-3 text-xs text-left cursor-pointer',
        'focus:outline-none',
        className,
      ].join(' ')
    : [
        'flex items-center gap-1.5 border rounded-md bg-surface transition-colors cursor-pointer',
        'focus:outline-none focus:border-foreground w-full',
        sm ? 'px-3 py-2 text-sm' : 'px-2 py-1 text-xs',
        active ? 'text-accent' : 'text-foreground',
        borderCls,
        className,
      ].join(' ')

  const panel = (
    <div
      ref={panelRef}
      className="bg-surface border border-borderLight rounded-xl shadow-sm overflow-x-hidden overflow-y-auto"
      style={
        portal
          ? {
              position: 'fixed',
              top: fixedPos?.top ?? 0,
              left: fixedPos?.left ?? 0,
              maxHeight: fixedPos?.maxHeight,
              // cell panels are pinned to an exact (cell − 8px) width; others may grow.
              ...(cell ? { width: fixedPos?.width } : { minWidth: fixedPos?.width }),
              zIndex: z.popover,
            }
          : { position: 'absolute', top: '100%', marginTop: '4px', left: 0, minWidth: '100%', zIndex: 10 }
      }
    >
      {header && <DropdownMenuGroup divider>{header(() => setOpen(false))}</DropdownMenuGroup>}
      <DropdownMenuGroup>
        {options.map(opt => {
          const selected = opt.value === value
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => { onChange(opt.value); setOpen(false) }}
              className={[
                'flex items-center gap-2 w-full px-2 rounded-md text-left cursor-pointer hover:bg-muted',
                panelSm ? 'h-8' : 'h-7',
              ].join(' ')}
            >
              <span
                className={[
                  'flex-1 whitespace-nowrap tracking-[-0.35px] text-foreground',
                  panelSm ? 'text-sm' : 'text-xs',
                  selected ? 'font-medium' : '',
                ].join(' ')}
              >
                {opt.label}
              </span>
              {selected && (
                <Check size={panelSm ? 16 : 14} className="shrink-0 text-foreground" />
              )}
            </button>
          )
        })}
      </DropdownMenuGroup>
    </div>
  )

  const showPlaceholder = value === '' && placeholder !== undefined

  return (
    <div ref={wrapperRef} className={cell ? 'relative w-full h-full' : 'relative'}>
      {label && (
        <label className="text-sm font-medium text-foregroundMuted mb-1 block tracking-[-0.35px]">
          {label}
        </label>
      )}
      <button ref={buttonRef} type="button" onClick={() => setOpen(v => !v)} className={triggerCls}>
        <span
          className={`flex-1 text-left truncate tracking-[-0.35px] ${
            cell && (showPlaceholder || value === '') ? 'text-accent' : ''
          }`}
        >
          {showPlaceholder ? placeholder : selectedLabel}
        </span>
        {adornment}
        <ChevronDownSmall
          size={sm || cell ? 16 : 12}
          className={`shrink-0 ${cell ? 'transition-[transform,color] text-accent group-hover:text-foreground' : 'transition-transform'} ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (portal ? createPortal(panel, document.body) : panel)}
      {error && <p className="text-xs text-negative mt-1">{error}</p>}
    </div>
  )
}
