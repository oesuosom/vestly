import { useState } from 'react'
import anthropicIcon from '@/assets/providers/anthropic.png'
import { useSettings } from '@/context/SettingsContext'
import { ApiKeyRow, ProviderRow } from './ProviderRows'

export function AiProvidersSettingsPage() {
  const { claudeApiKey, anthropicEnabled, updateClaudeApiKey, updateAnthropicEnabled } = useSettings()
  const [isExpanded, setIsExpanded] = useState(false)

  return (
    <div className="flex flex-col gap-6 h-full overflow-y-auto scrollbar-none p-6 bg-surface rounded-lg shadow-[0px_8px_16px_-4px_rgba(10,10,10,0.05)]">
      <div className="flex flex-col gap-0 shrink-0">
        <div className="flex items-center h-9">
          <h2 className="flex-1 text-[18px] font-medium text-foreground tracking-[-0.45px] leading-none">
            AI Providers
          </h2>
        </div>
        <p className="text-sm text-foregroundMuted tracking-[-0.35px] leading-none">
          Configure AI providers for portfolio insights.
        </p>
      </div>

      <div className="flex flex-col gap-4 shrink-0">
        <div className="flex flex-col rounded-lg overflow-clip">
          <ProviderRow
            icon={anthropicIcon}
            name="Anthropic"
            description={!claudeApiKey && !anthropicEnabled ? 'Add an API key to enable this provider.' : 'Claude AI models from Anthropic'}
            enabled={anthropicEnabled}
            onToggle={updateAnthropicEnabled}
            hasApiKey
            apiKeyMissing={!claudeApiKey}
            isExpanded={isExpanded}
            onToggleExpand={() => setIsExpanded((v) => !v)}
          />
          {isExpanded && (
            <ApiKeyRow provider="Anthropic" savedKey={claudeApiKey} onSave={updateClaudeApiKey} isLast />
          )}
        </div>
      </div>

      <div className="flex flex-col rounded-lg overflow-clip shrink-0">
        <div className="bg-purpleForeground p-4">
          <p className="text-sm text-purple dark:text-foreground tracking-[-0.35px] leading-relaxed">
            Generates AI summaries on the overview and account pages. Only Claude Haiku 5.5 is used — very low cost (well under $0.01 per summary).
          </p>
        </div>
      </div>
    </div>
  )
}
