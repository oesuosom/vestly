import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { format } from 'date-fns'
import { Calendar } from './Calendar'
import type { DateRange } from './Calendar'
import { Button } from './Button'
import { Calendar as CalendarIcon } from '@/generated/icons'
import { z } from '@/utils/tokens'
import { useEscapeKey } from '@/hooks/useEscapeKey'
import { useFocusTrap } from '@/hooks/useFocusTrap'

export type { DateRange }

type DatePickerInputProps = {
  value?: DateRange
  onChange: (value: DateRange | undefined) => void
  showPanel?: boolean
  placeholder?: string
  disabled?: boolean
}

function formatRange(range: DateRange | undefined, placeholder: string): string {
  if (!range?.from) return placeholder
  if (!range.to) return `From ${format(range.from, 'MMM d')}`
  return `${format(range.from, 'MMM d')} – ${format(range.to, 'MMM d, yyyy')}`
}

export function DatePickerInput({
  value,
  onChange,
  showPanel = false,
  placeholder = 'All time',
  disabled = false,
}: DatePickerInputProps) {
  const [open, setOpen] = useState(false)
  const [panelPos, setPanelPos] = useState<{ top: number; right: number } | null>(null)

  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef   = useRef<HTMLDivElement>(null)

  // Close on outside click
  useEffect(() => {
    if (!open) return
    function onPointerDown(e: PointerEvent) {
      const target = e.target as Node
      if (
        !triggerRef.current?.contains(target) &&
        !panelRef.current?.contains(target)
      ) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  // Close on Escape — only while topmost, so one inside a modal leaves the modal open
  useEscapeKey(open, () => setOpen(false))

  // Portalled to the end of <body>, so without a trap Tab from the trigger
  // walks the page behind the open panel before reaching it.
  useFocusTrap(panelRef, open, { returnFocusTo: triggerRef })

  // Keep panel anchored to the trigger while scrolling
  useEffect(() => {
    if (!open) return
    function updatePos() {
      if (triggerRef.current) {
        const r = triggerRef.current.getBoundingClientRect()
        setPanelPos({ top: r.bottom + 8, right: window.innerWidth - r.right - 8 })
      }
    }
    window.addEventListener('scroll', updatePos, true)
    return () => window.removeEventListener('scroll', updatePos, true)
  }, [open])

  function handleToggle() {
    if (!open && triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect()
      setPanelPos({ top: r.bottom + 8, right: window.innerWidth - r.right - 8 })
    }
    setOpen(v => !v)
  }

  function handleSelect(range: DateRange | undefined) {
    onChange(range)
    if (!range) setOpen(false)
  }

  const label    = formatRange(value, placeholder)

  const panel = (
    <div
      ref={panelRef}
      style={
        panelPos
          ? { position: 'fixed', top: panelPos.top, right: panelPos.right, zIndex: z.popover }
          : { display: 'none' }
      }
    >
      <Calendar
        mode="range"
        selected={value}
        onSelect={handleSelect}
        showPanel={showPanel}
      />
    </div>
  )

  return (
    <div className="relative inline-flex">
      <Button
        ref={triggerRef}
        variant="secondary"
        icon={CalendarIcon}
        iconPosition="left"
        onClick={handleToggle}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        {label}
      </Button>
      {open && createPortal(panel, document.body)}
    </div>
  )
}
