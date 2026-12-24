import { useEffect, useRef, useState } from 'react'
import { useSettings } from '@/context/SettingsContext'
import { AllocationIcon } from '@/components/ui/AllocationIcon'
import type { AllocationType } from '@/components/ui/AllocationIcon'
import type { AllocationGroup, AssetCategory } from '@/types'
import { DEFAULT_ALLOCATION_GROUPS } from '@/types'
import { ASSET_CATEGORY_LABELS } from '@/domain/assetCategories'
import { Button } from '@/components/ui/Button'

const CATEGORY_COLOR: Record<AssetCategory, string> = {
  bond:   'var(--color-blue)',
  stock:  'var(--color-purple)',
  etf:    'var(--color-purple)',
  cash:   'var(--color-neutral)',
  crypto: 'var(--color-orange)',
}

const THRESHOLD_OPTIONS: { value: number; label: string }[] = [
  { value: 2.5, label: '2,5' },
  { value: 5,   label: '5,0' },
  { value: 7.5, label: '7,5' },
  { value: 10,  label: '10'  },
  { value: 15,  label: '15'  },
]

// Pixels dragged per 1% change. Lower = more sensitive.
const DRAG_SENSITIVITY = 4

// The box around the number and its %, reaching past them so the digits stay put.
const TARGET_BOX = '-mr-2 h-7 px-2 flex items-center gap-0.5 rounded-md text-sm font-medium text-foreground tracking-[-0.35px]'

type ScrubInputProps = {
  value: number
  max: number
  /** Names the target for screen readers, e.g. "Bonds target (%)". */
  label: string
  onChange: (value: number) => void
  onCommit: (value: number) => void
}

/** A target: drag it, click it to type, or focus it and use the arrow keys or Enter. */
function ScrubInput({ value, max, label, onChange, onCommit }: ScrubInputProps) {
  const [editDraft, setEditDraft] = useState<string | null>(null)
  const numberRef = useRef<HTMLDivElement>(null)
  // Enter opened the typing field: select the number, so typing replaces it.
  const openedByKeyRef = useRef(false)
  // Enter closed it: the number gets focus back once it's on the page again.
  const refocusRef = useRef(false)

  useEffect(() => {
    if (editDraft === null && refocusRef.current) {
      refocusRef.current = false
      numberRef.current?.focus()
    }
  }, [editDraft])

  function handleNumberKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      if (e.key === 'ArrowUp' && value < max) onCommit(value + 1)
      if (e.key === 'ArrowDown' && value > 0) onCommit(value - 1)
    } else if (e.key === 'Enter' && !e.repeat) {
      e.preventDefault()
      openedByKeyRef.current = true
      setEditDraft(String(value))
    }
  }

  function handleMouseDown(e: React.MouseEvent) {
    // Prevent text selection and default focus during drag detection
    e.preventDefault()
    const startX = e.clientX
    const startValue = value
    let hasDragged = false
    let latest = value

    document.body.style.cursor = 'ew-resize'

    function handleMouseMove(ev: MouseEvent) {
      const delta = ev.clientX - startX
      if (!hasDragged && Math.abs(delta) < 4) return
      hasDragged = true
      latest = Math.round(Math.max(0, Math.min(max, startValue + delta / DRAG_SENSITIVITY)))
      onChange(latest)
    }

    function handleMouseUp() {
      document.body.style.cursor = ''
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
      if (!hasDragged) {
        // Plain click — enter text editing mode
        openedByKeyRef.current = false
        setEditDraft(String(startValue))
      } else {
        onCommit(latest)
      }
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)
  }

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    setEditDraft(e.target.value)
    const n = parseInt(e.target.value, 10)
    // An empty field counts as 0, which is what leaving it saves.
    onChange(Math.max(0, Math.min(max, isNaN(n) ? 0 : n)))
  }

  function handleInputBlur() {
    const n = parseInt(editDraft ?? '', 10)
    const clamped = Math.max(0, Math.min(max, isNaN(n) ? 0 : n))
    setEditDraft(null)
    onCommit(clamped)
  }

  if (editDraft !== null) {
    return (
      <div className={`${TARGET_BOX} bg-surface shadow-[inset_0_0_0_1px_var(--color-foreground)]`}>
        <input
          type="number"
          value={editDraft}
          min={0}
          max={max}
          aria-label={label}
          onChange={handleInputChange}
          onBlur={handleInputBlur}
          onFocus={(e) => { if (openedByKeyRef.current) e.currentTarget.select() }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.repeat) return
            e.preventDefault()
            refocusRef.current = true
            e.currentTarget.blur()
          }}
          autoFocus
          style={{ width: `${Math.max(editDraft.length, 1)}ch` }}
          className="min-w-0 bg-transparent outline-none text-right [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
        />
        <span>%</span>
      </div>
    )
  }

  return (
    <div
      ref={numberRef}
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
      onMouseDown={handleMouseDown}
      onKeyDown={handleNumberKeyDown}
      className={`${TARGET_BOX} cursor-ew-resize select-none outline-none focus-visible:bg-surface focus-visible:shadow-[inset_0_0_0_1px_var(--color-foreground)]`}
    >
      <span>{value}</span>
      <span>%</span>
    </div>
  )
}

export function PortfolioSettingsPage() {
  const { allocationGroups, rebalancingThreshold, updateAllocationGroups, updateRebalancingThreshold } =
    useSettings()

  // The target being dragged or typed, until it's saved. Every other number
  // comes straight from settings, so a change made elsewhere (another tab)
  // shows at once.
  const [draft, setDraft] = useState<{ id: string; value: number } | null>(null)

  /** The target on screen: the one being dragged or typed, else the saved one. */
  function shownTarget(group: AllocationGroup): number {
    return draft?.id === group.id ? draft.value : group.target
  }

  const unassigned = 100 - allocationGroups.reduce((sum, g) => sum + shownTarget(g), 0)

  // Max a group can be set to without pushing the total above 100%
  function maxForGroup(id: string): number {
    const othersTotal = allocationGroups
      .filter((g) => g.id !== id)
      .reduce((sum, g) => sum + g.target, 0)
    return Math.max(0, 100 - othersTotal)
  }

  function handleTargetChange(id: string, value: number) {
    setDraft({ id, value })
  }

  function handleTargetCommit(id: string, value: number) {
    setDraft(null)
    updateAllocationGroups(allocationGroups.map((g) => (g.id === id ? { ...g, target: value } : g)))
  }

  function handleResetDefaults() {
    updateAllocationGroups(DEFAULT_ALLOCATION_GROUPS)
    updateRebalancingThreshold(5)
  }

  return (
    <div className="w-full h-full bg-surface rounded-lg shadow-[0px_8px_16px_-4px_rgba(10,10,10,0.05)] p-6 flex flex-col gap-6 overflow-y-auto scrollbar-none">
      {/* Header */}
      <div className="flex flex-col">
        <div className="h-9 flex items-center gap-2">
          <h1 className="flex-1 min-w-0 text-lg font-medium text-foreground tracking-[-0.45px]">Portfolio</h1>
          <Button variant="secondary" onClick={handleResetDefaults}>
            Reset defaults
          </Button>
        </div>
        <p className="text-sm text-foregroundMuted tracking-[-0.35px] whitespace-nowrap">
          Manage your allocation groups and rebalancing settings.
        </p>
      </div>

      {/* Allocation Groups */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-foreground tracking-[-0.35px]">Allocation Groups</p>
          {/* Not a live region: it would be read out on every step of a drag. */}
          {unassigned > 0 && (
            <p className="text-sm text-foregroundMuted tracking-[-0.35px]">{unassigned}% not assigned</p>
          )}
        </div>
        <div className="rounded-lg overflow-hidden">
          {allocationGroups.map((group, i) => {
            const iconType = (group.id.charAt(0).toUpperCase() + group.id.slice(1)) as AllocationType
            const isLast = i === allocationGroups.length - 1
            return (
              <div
                key={group.id}
                className={`h-14 bg-muted flex items-center gap-3 px-3${isLast ? '' : ' border-b border-surface'}`}
              >
                <AllocationIcon type={iconType} />
                <span className="flex-1 min-w-0 text-sm font-medium text-foreground tracking-[-0.35px]">
                  {group.name}
                </span>
                <div className="flex items-center gap-3 pr-1">
                  {group.categories.map((cat) => {
                    const label = ASSET_CATEGORY_LABELS[cat]
                    const color = CATEGORY_COLOR[cat]
                    return (
                      <div key={cat} className="bg-surface px-2 py-1.5 rounded-full flex items-center gap-1.5 shrink-0">
                        <span className="size-1.5 rounded-full shrink-0" style={{ background: color }} />
                        <span className="text-xs font-medium text-foreground whitespace-nowrap">{label}</span>
                      </div>
                    )
                  })}
                  <div className="w-12 flex justify-end">
                    <ScrubInput
                      value={shownTarget(group)}
                      max={maxForGroup(group.id)}
                      label={`${group.name} target (%)`}
                      onChange={(v) => handleTargetChange(group.id, v)}
                      onCommit={(v) => handleTargetCommit(group.id, v)}
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Rebalancing */}
      <div className="flex flex-col gap-4">
        <p className="text-sm font-medium text-foreground tracking-[-0.35px]">Rebalancing</p>
        <div className="rounded-lg overflow-hidden">
          <div className="h-14 bg-muted pl-4 pr-3 flex items-center gap-3">
            <p id="rebalancing-threshold-label" className="flex-1 min-w-0 text-sm font-medium text-foregroundMuted tracking-[-0.35px]">
              Alert threshold (%)
            </p>
            <div role="group" aria-labelledby="rebalancing-threshold-label" className="flex gap-0.5 items-center">
              {THRESHOLD_OPTIONS.map(({ value, label }) => {
                const isActive = value === rebalancingThreshold
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => updateRebalancingThreshold(value)}
                    className={`h-7 px-2 rounded-md min-w-[40px] text-sm font-semibold text-center tracking-[-0.35px] transition-colors${
                      isActive
                        ? ' bg-surface text-foreground shadow-[0px_0px_0px_1px_var(--color-border-control)]'
                        : ' text-foregroundMuted'
                    }`}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
