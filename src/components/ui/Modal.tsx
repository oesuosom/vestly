import { type CSSProperties, type DragEventHandler, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/Button'
import { Cross } from '@/generated/icons'
import { useEnterExit } from '@/hooks/useEnterExit'
import { useEscapeKey } from '@/hooks/useEscapeKey'
import { focusOpener, useFocusTrap } from '@/hooks/useFocusTrap'
import { useScrollLock } from '@/hooks/useScrollLock'
import { CAPPED_PANEL_HEIGHT } from './modalLayout'

type ModalSize = 'sm' | 'md' | 'lg'
type ModalVariant = 'default' | 'card'

type ModalProps = {
  isOpen: boolean
  onClose: () => void
  title: string
  size?: ModalSize
  variant?: ModalVariant
  /** `card` variant only — colour for the top gradient wash behind the header/preview. */
  accentColor?: string
  /** `card` variant only — centred block rendered between the header and the content. */
  preview?: ReactNode
  /** `card` variant only — hide the header/close and let children fill the panel
   *  (e.g. a full-bleed success card). */
  hideHeader?: boolean
  /** Drag handlers forwarded to the modal panel (e.g. a full-modal file drop zone). */
  onDragOver?: DragEventHandler<HTMLDivElement>
  onDragLeave?: DragEventHandler<HTMLDivElement>
  onDrop?: DragEventHandler<HTMLDivElement>
  /** When true, highlights the panel to signal an active drag-over. */
  dragActive?: boolean
  /**
   * `card` variant only — cap the panel at 576 px (less on short screens, with
   * a 16 px margin from the viewport's edges). The header stays put and the
   * content must scroll inside itself (the import steps' `ImportScrollBody`).
   */
  capHeight?: boolean
  children: ReactNode
}

const sizeClasses: Record<ModalSize, string> = {
  sm: 'w-[400px]',
  md: 'w-[560px]',
  lg: 'w-[720px]',
}

const cardWidthClasses: Record<ModalSize, string> = {
  sm: 'w-[384px]',
  md: 'w-[512px]',
  lg: 'w-[640px]',
}

function ModalContent({ isOpen, onClose, title, size = 'sm', variant = 'default', accentColor, preview, hideHeader, onDragOver, onDragLeave, onDrop, dragActive, capHeight, children }: ModalProps) {
  const { mounted, open } = useEnterExit(isOpen, 350)

  useEscapeKey(open, onClose)

  useScrollLock(mounted)

  // What had focus when the modal opened, so closing can hand it back (a menu
  // item's menu button, since the item closes with its menu). Read during
  // render, on the render that opens it: by the time an effect runs, a field
  // with autoFocus inside (Close position's amount) has already taken it.
  const [opener, setOpener] = useState<HTMLElement | null>(null)
  const [wasOpen, setWasOpen] = useState(false)
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen)
    if (isOpen) setOpener(focusOpener())
  }
  const openerRef = useMemo(() => ({ current: opener }), [opener])

  // Move focus into the dialog on open, unless a field inside already took it.
  // The panel itself takes it, so a screen reader announces the dialog by its
  // title and no focus ring lights up on the first control.
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!isOpen) return
    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) panel.focus()
  }, [isOpen])

  // Portalled to the end of <body>, so without a trap Tab walks the page
  // behind the open dialog.
  useFocusTrap(panelRef, isOpen, { returnFocusTo: openerRef, modal: true })

  const titleId = useId()

  if (!mounted) return null

  const isCard = variant === 'card'
  const widthClass = isCard ? cardWidthClasses[size] : sizeClasses[size]
  const capped = isCard && capHeight
  const heightClass = capped ? `${CAPPED_PANEL_HEIGHT} flex flex-col overflow-hidden` : 'max-h-[90vh] overflow-y-auto overscroll-contain'

  return (
    <div
      className={`fixed inset-0 bg-black/20 dark:bg-black/60 z-modal flex items-center justify-center transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
      // While it plays its exit animation, keep its controls out of the tab
      // order and the accessibility tree.
      inert={!isOpen}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        // Without a header there is no visible title to point at.
        {...(isCard && hideHeader ? { 'aria-label': title } : { 'aria-labelledby': titleId })}
        tabIndex={-1}
        className={`relative ${isCard ? 'bg-background' : 'bg-surface'} rounded-xl shadow-md border ${dragActive ? 'border-foreground ring-1 ring-foreground' : 'border-border'} ${widthClass} ${heightClass} t-dialog-slide transition-colors outline-none`}
        data-open={open}
        onClick={(e) => e.stopPropagation()}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {isCard ? (
          <>
            {accentColor && (
              <div
                className="t-modal-accent pointer-events-none absolute inset-x-0 top-0 h-48"
                style={{
                  '--modal-accent': accentColor,
                  // Fades out completely, so it leaves no edge on a dark dialog.
                  background: 'linear-gradient(to bottom, var(--modal-accent), transparent)',
                } as CSSProperties}
              />
            )}
            {!hideHeader && (
              <div className="relative shrink-0 flex items-center gap-2 px-6 pt-5 pb-3">
                <p id={titleId} className="flex-1 text-sm font-semibold text-foreground [font-feature-settings:'lnum'_1,'tnum'_1]">
                  {title}
                </p>
                <button
                  onClick={onClose}
                  className="text-accent hover:text-foreground transition-colors cursor-pointer"
                  aria-label="Close"
                >
                  <Cross size={20} aria-hidden="true" />
                </button>
              </div>
            )}
            {preview && <div className="relative shrink-0">{preview}</div>}
            {hideHeader ? (
              <div className={`relative ${capped ? 'flex min-h-0 flex-col' : ''}`}>{children}</div>
            ) : (
              <div className={`relative p-1.5 ${capped ? 'flex min-h-0 flex-col' : ''}`}>{children}</div>
            )}
          </>
        ) : (
          <>
            <div className="px-6 pt-6 pb-4 flex items-center justify-between">
              <h2 id={titleId} className="text-base font-semibold text-foreground">{title}</h2>
              <Button variant="ghost" icon={Cross} iconPosition="only" onClick={onClose} aria-label="Close" />
            </div>

            {children}
          </>
        )}
      </div>
    </div>
  )
}

export function Modal(props: ModalProps) {
  return createPortal(<ModalContent {...props} />, document.body)
}
