import { useState } from 'react'
import { ChevronTopSmall, Eye, Nut } from '@/generated/icons'
import { Button } from '@/components/ui/Button'
import { Toggle } from '@/components/ui/Toggle'

type ProviderRowProps = {
  icon: string
  name: string
  description: string
  enabled: boolean
  onToggle: (enabled: boolean) => void
  hasApiKey?: boolean
  apiKeyMissing?: boolean
  isExpanded?: boolean
  onToggleExpand?: () => void
  isLast?: boolean
}

export function ProviderRow({
  icon,
  name,
  description,
  enabled,
  onToggle,
  hasApiKey,
  apiKeyMissing,
  isExpanded,
  onToggleExpand,
  isLast,
}: ProviderRowProps) {
  return (
    <div
      className={`flex items-center gap-3 h-14 p-3 bg-muted shrink-0 ${!isLast ? 'border-b border-surface' : ''}`}
    >
      <img src={icon} alt={name} className="size-8 rounded-lg object-cover shrink-0" />
      <div className="flex flex-col gap-1 flex-1 min-w-0">
        <span className="text-sm font-medium text-foreground tracking-[-0.35px] leading-none">{name}</span>
        <span className="text-xs text-foregroundMuted tracking-[-0.3px] truncate leading-none">
          {description}
        </span>
      </div>
      <div className="flex items-center gap-3 pr-1 shrink-0">
        {hasApiKey && (
          <Button
            variant="ghost"
            iconPosition="only"
            icon={isExpanded ? ChevronTopSmall : Nut}
            aria-label={isExpanded ? `Hide ${name} settings` : `Show ${name} settings`}
            onClick={onToggleExpand}
          />
        )}
        <Toggle checked={enabled} onChange={onToggle} disabled={apiKeyMissing && !enabled} label={name} />
      </div>
    </div>
  )
}

type ApiKeyRowProps = {
  /** Provider name, so the show/hide button says whose key it reveals. */
  provider: string
  savedKey: string
  onSave: (key: string) => void
  isLast?: boolean
}

export function ApiKeyRow({ provider, savedKey, onSave, isLast }: ApiKeyRowProps) {
  const [value, setValue] = useState(savedKey)
  const [showKey, setShowKey] = useState(false)
  const isDirty = value !== savedKey

  return (
    <div
      className={`flex items-center gap-3 h-14 pl-4 pr-3 py-3 bg-muted shrink-0 ${!isLast ? 'border-b border-surface' : ''}`}
    >
      <input
        type={showKey ? 'text' : 'password'}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Enter API Key"
        className="flex-1 min-w-0 bg-transparent text-sm font-medium text-foreground tracking-[-0.35px] placeholder:text-accent outline-none"
      />
      <div className="flex items-center gap-3 pr-1 shrink-0">
        <Button
          variant="ghost"
          iconPosition="only"
          icon={Eye}
          aria-label={showKey ? `Hide ${provider} API key` : `Show ${provider} API key`}
          onClick={() => setShowKey((v) => !v)}
        />
        <button
          onClick={() => isDirty && onSave(value)}
          className={`w-10 text-sm font-semibold text-foreground tracking-[-0.35px] transition-opacity ${isDirty ? 'opacity-100 cursor-pointer' : 'opacity-50 cursor-default'}`}
        >
          Save
        </button>
      </div>
    </div>
  )
}
