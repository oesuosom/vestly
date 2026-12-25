/**
 * The three screens every import flow shows (working, failed, finished) and
 * the parts the statement previews share: status lines, info rows and the
 * collapsible warnings.
 *
 * They are kept here so a change to one lands in every flow at once. They are presentational only, so a flow keeps full control of its own
 * wording.
 */
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Spinner } from '@/components/ui/Spinner'
import { InlineAlert } from '@/components/ui/InlineAlert'
import { ChevronDownSmall, CircleCheck, CircleCross, Skip } from '@/generated/icons'
import { ImportScrollBody } from './ImportScrollBody'
import { IMPORT_CARD } from './importLayout'

/**
 * Message plus optional second line, used by the spinner and done cards.
 *
 * `tabularNumerals` is on for the done screen, which reports counts and amounts
 * that should line up, and off for the spinner.
 */
function CardMessage({
  message,
  detail,
  tabularNumerals = false,
}: {
  message: string
  detail?: string
  tabularNumerals?: boolean
}) {
  const primary = (
    <p
      className={`text-sm font-medium text-foreground tracking-[-0.35px] ${
        tabularNumerals ? "[font-feature-settings:'lnum'_1,'tnum'_1]" : ''
      }`}
    >
      {message}
    </p>
  )
  if (!detail) return primary
  return (
    <div className="flex flex-col gap-1">
      {primary}
      <p className="text-sm text-accent tracking-[-0.35px]">{detail}</p>
    </div>
  )
}

/** Work in progress — parsing files, fetching rates. */
export function ImportSpinnerCard({ message, detail }: { message: string; detail?: string }) {
  return (
    <div className="bg-surface rounded-lg shadow-xs overflow-hidden">
      <div className="px-6 py-12 flex flex-col items-center gap-4 text-center">
        <Spinner size={16} className="text-accent" />
        <CardMessage message={message} detail={detail} />
      </div>
    </div>
  )
}

/** Parsing failed — the only way on is back. */
export function ImportErrorCard({ message, onBack }: { message: string; onBack: () => void }) {
  return (
    <div className={IMPORT_CARD}>
      <ImportScrollBody className="p-5">
        <InlineAlert variant="negative">{message}</InlineAlert>
      </ImportScrollBody>
      <div className="border-t border-borderLight p-5 flex items-center">
        <Button variant="secondary" onClick={onBack} className="w-20">Back</Button>
      </div>
    </div>
  )
}

/**
 * Success. Rendered headerless by the modal, so it carries its own gradient
 * wash instead of the usual card chrome.
 */
export function ImportDoneCard({
  message,
  detail,
  onDone,
}: {
  message: string
  detail?: string
  onDone: () => void
}) {
  return (
    <div className="relative overflow-hidden rounded-xl bg-surface">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-48"
        style={{ background: 'linear-gradient(to bottom, var(--color-positive-foreground), rgba(255,255,255,0))' }}
      />
      <div className="relative px-6 py-12 flex flex-col items-center gap-4 text-center">
        <CircleCheck size={24} className="text-positive" />
        <CardMessage message={message} detail={detail} tabularNumerals />
        <Button variant="primary" onClick={onDone}>Done</Button>
      </div>
    </div>
  )
}

/** One line of a preview's summary; `details` are smaller lines under it. */
export function StatusLine({
  icon,
  children,
  details,
}: {
  icon: 'check' | 'skip' | 'warning'
  children: string
  details?: ReactNode
}) {
  return (
    <div className="flex items-start gap-2">
      {icon === 'check' && <CircleCheck size={16} className="text-positive shrink-0 mt-0.5" />}
      {icon === 'skip' && <Skip size={16} className="text-accent shrink-0 mt-0.5" />}
      {icon === 'warning' && <CircleCross size={16} className="text-warning shrink-0 mt-0.5" />}
      <div className="flex flex-col gap-0.5 min-w-0">
        <span className={`text-sm font-medium tracking-[-0.35px] tabular-nums ${icon === 'check' ? 'text-foreground' : 'text-foregroundMuted'}`}>{children}</span>
        {details}
      </div>
    </div>
  )
}

/** A label and its value in a preview's info box. */
export function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-accent tracking-[-0.35px]">{label}</span>
      <span className="text-foreground font-medium tracking-[-0.35px] text-right">{value}</span>
    </div>
  )
}

/** "View warnings": closed at first, scrolls when there are many. */
export function CollapsibleWarnings({ warnings }: { warnings: { where: string; message: string; raw: string; summary?: string }[] }) {
  const [open, setOpen] = useState(false)
  if (warnings.length === 0) return null
  return (
    <div className="border border-borderLight rounded-md overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between px-4 py-3 text-sm text-foregroundMuted tracking-[-0.35px] hover:bg-muted transition-colors cursor-pointer"
      >
        <span>View warnings</span>
        <ChevronDownSmall size={16} className={`transition-transform text-accent ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="border-t border-borderLight divide-y divide-borderLight max-h-48 overflow-y-auto">
          {warnings.map((w, i) => (
            <div key={i} className="px-4 py-4 flex flex-col gap-1">
              <p className="text-xs font-medium text-accent tabular-nums">{w.where}</p>
              <p className="text-sm text-negative tracking-[-0.35px]">{w.message}</p>
              <p className="text-xs font-medium text-accent truncate" title={w.raw}>{w.summary ?? w.raw}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
