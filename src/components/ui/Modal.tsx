import { type CSSProperties, type DragEventHandler, type ReactNode, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Cross } from '@/generated/icons'
import { useEnterExit } from '@/hooks/useEnterExit'
import { useEscapeKey } from '@/hooks/useEscapeKey'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useScrollLock } from '@/hooks/useScrollLock'
import { CAPPED_PANEL_HEIGHT } from './modalLayout'

type ModalSize = 'sm' | 'md' | 'lg'

type ModalProps = {
  isOpen: boolean
  onClose: () => void
  title: string
  size?: ModalSize
  /** Colour for the top gradient wash behind the header/preview. */
  accentColor?: string
  /** Centred block rendered between the header and the content. */
  preview?: ReactNode
  /** Hide the header/close and let children fill the panel
   *  (e.g. a full-bleed success card). */
  hideHeader?: boolean
  /** Drag handlers forwarded to the modal panel (e.g. a full-modal file drop zone). */
  onDragOver?: DragEventHandler<HTMLDivElement>
  onDragLeave?: DragEventHandler<HTMLDivElement>
  onDrop?: DragEventHandler<HTMLDivElement>
  /** When true, highlights the panel to signal an active drag-over. */
  dragActive?: boolean
  /**
   * Cap the panel at 576 px (less on short screens, with
   * a 16 px margin from the viewport's edges). The header stays put and the
   * content must scroll inside itself (the import steps' `ImportScrollBody`).
   */
  capHeight?: boolean
  children: ReactNode
}

const sizeClasses: Record<ModalSize, string> = {
  sm: 'w-[384px]',
  md: 'w-[512px]',
  lg: 'w-[640px]',
}

function ModalContent({ isOpen, onClose, title, size = 'sm', accentColor, preview, hideHeader, onDragOver, onDragLeave, onDrop, dragActive, capHeight, children }: ModalProps) {
  const { mounted, open } = useEnterExit(isOpen, 350)

  useEscapeKey(open, onClose)

  useScrollLock(mounted)

  const panelRef = useRef<HTMLDivElement>(null)
  useDialogFocus(panelRef, isOpen)

  const titleId = useId()

  if (!mounted) return null

  const heightClass = capHeight ? `${CAPPED_PANEL_HEIGHT} flex flex-col overflow-hidden` : 'max-h-[90vh] overflow-y-auto overscroll-contain'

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
        {...(hideHeader ? { 'aria-label': title } : { 'aria-labelledby': titleId })}
        tabIndex={-1}
        className={`relative bg-background rounded-xl shadow-md border ${dragActive ? 'border-foreground ring-1 ring-foreground' : 'border-border'} ${sizeClasses[size]} ${heightClass} t-dialog-slide transition-colors outline-none`}
        data-open={open}
        onClick={(e) => e.stopPropagation()}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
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
          <div className={`relative ${capHeight ? 'flex min-h-0 flex-col' : ''}`}>{children}</div>
        ) : (
          <div className={`relative p-1.5 ${capHeight ? 'flex min-h-0 flex-col' : ''}`}>{children}</div>
        )}
      </div>
    </div>
  )
}

export function Modal(props: ModalProps) {
  return createPortal(<ModalContent {...props} />, document.body)
}
