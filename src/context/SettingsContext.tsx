import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import {
  DEFAULT_ALLOCATION_GROUPS,
  DEFAULT_SETTINGS,
  type AllocationGroup,
  type ExchangeRateProviderId,
  type InstrumentAlias,
  type PriceProviderId,
  type Settings,
  type ThemeMode,
} from '@/types'
import { KEYS, saveSettings, StorageQuotaError } from '@/storage/portfolioStore'

type SettingsActions = {
  updateAllocationGroups: (groups: AllocationGroup[]) => void
  updateRebalancingThreshold: (value: number) => void
  updateCoinGeckoApiKey: (key: string) => void
  updateClaudeApiKey: (key: string) => void
  updatePriceProvider: (id: PriceProviderId, apiKey: string, enabled: boolean) => void
  updateExchangeRateProvider: (id: ExchangeRateProviderId, apiKey: string | undefined, enabled: boolean) => void
  updateInstrumentAliases: (aliases: Record<string, InstrumentAlias>) => void
  updateUserName: (name: string) => void
  updateUserAvatar: (avatar: string | undefined) => void
  updateTheme: (theme: ThemeMode) => void
  updateNbpEnabled: (enabled: boolean) => void
  updateCoinGeckoEnabled: (enabled: boolean) => void
  updateAnthropicEnabled: (enabled: boolean) => void
}

type SettingsContextValue = Settings & SettingsActions & {
  /** Why the last settings save failed (a full quota), or null once one succeeds. */
  settingsSaveError: string | null
}

const SettingsContext = createContext<SettingsContextValue | null>(null)

/**
 * Parse saved settings. Values that were saved are kept as they are; only
 * missing ones take the defaults — so a provider someone switched off stays off,
 * and AI stays off for anyone who never switched it on, even with a key saved.
 * A `timezone` saved by earlier versions (the setting did nothing) is dropped.
 */
export function migrateSettings(raw: string): Settings {
  const { timezone: _timezone, ...parsed } = JSON.parse(raw) as Settings & {
    timezone?: unknown
  }

  return {
    ...DEFAULT_SETTINGS,
    ...parsed,
    allocationGroups: parsed.allocationGroups ?? DEFAULT_ALLOCATION_GROUPS,
    priceProvider: { ...DEFAULT_SETTINGS.priceProvider, ...parsed.priceProvider },
    exchangeRateProvider: { ...DEFAULT_SETTINGS.exchangeRateProvider, ...parsed.exchangeRateProvider },
    userAvatar: isImageDataUrl(parsed.userAvatar) ? parsed.userAvatar : undefined,
  }
}

/**
 * Older versions saved any picked file as the photo, e.g. a CSV, which shows
 * as a broken image (#106). Only an image data URL is kept.
 */
function isImageDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('data:image/')
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(() => {
    try {
      const raw = localStorage.getItem(KEYS.SETTINGS)
      if (raw) return migrateSettings(raw)
    } catch {
      // fall through
    }
    return DEFAULT_SETTINGS
  })

  // A full quota is reported, not thrown: thrown from this effect it would
  // unmount the app into the crash screen (#106). StorageErrorBanner shows the
  // message. It's kept with the settings that failed, so it goes away by
  // itself once newer settings save.
  const [failedSave, setFailedSave] = useState<{ settings: Settings; message: string } | null>(null)
  const settingsSaveError = failedSave?.settings === settings ? failedSave.message : null

  useEffect(() => {
    try {
      saveSettings(settings)
    } catch (err) {
      if (!(err instanceof StorageQuotaError)) throw err
      // Reports the result of writing to storage, an outside system; it only
      // runs when a write fails, so it can't loop.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFailedSave({ settings, message: err.message })
    }
  }, [settings])

  // Multi-tab sync: adopt settings written by other tabs. The `storage` event
  // only fires in tabs that did not perform the write; the save effect above
  // writes what was adopted straight back.
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key !== KEYS.SETTINGS || e.newValue === null) return
      try {
        setSettings(migrateSettings(e.newValue))
      } catch {
        // Malformed payload from another tab — keep current settings
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const [actions] = useState<SettingsActions>(() => {
    const patch = (change: Partial<Settings>) => setSettings((prev) => ({ ...prev, ...change }))
    return {
      updateAllocationGroups: (allocationGroups) => patch({ allocationGroups }),
      updateRebalancingThreshold: (rebalancingThreshold) => patch({ rebalancingThreshold }),
      updateCoinGeckoApiKey: (coinGeckoApiKey) => patch({ coinGeckoApiKey }),
      updateClaudeApiKey: (claudeApiKey) => patch({ claudeApiKey }),
      updatePriceProvider: (id, apiKey, enabled) => patch({ priceProvider: { id, apiKey, enabled } }),
      updateExchangeRateProvider: (id, apiKey, enabled) => patch({ exchangeRateProvider: { id, apiKey, enabled } }),
      updateInstrumentAliases: (instrumentAliases) => patch({ instrumentAliases }),
      updateUserName: (name) => patch({ userName: name || undefined }),
      updateUserAvatar: (userAvatar) => patch({ userAvatar }),
      updateTheme: (theme) => patch({ theme }),
      updateNbpEnabled: (nbpEnabled) => patch({ nbpEnabled }),
      updateCoinGeckoEnabled: (coinGeckoEnabled) => patch({ coinGeckoEnabled }),
      updateAnthropicEnabled: (anthropicEnabled) => patch({ anthropicEnabled }),
    }
  })

  useEffect(() => {
    const root = document.documentElement
    if (settings.theme === 'dark') {
      root.classList.add('dark')
      return
    }
    if (settings.theme === 'light') {
      root.classList.remove('dark')
      return
    }
    // system
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => root.classList.toggle('dark', mq.matches)
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [settings.theme])

  return (
    <SettingsContext.Provider
      value={{ ...settings, ...actions, settingsSaveError }}
    >
      {children}
    </SettingsContext.Provider>
  )
}

export function useSettings(): SettingsContextValue {
  const context = useContext(SettingsContext)
  if (!context) {
    throw new Error('useSettings must be used within a SettingsProvider')
  }
  return context
}
