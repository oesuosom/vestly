import { useCallback, useState, type ReactNode } from 'react'
import { SettingsDialog } from './SettingsDialog'
import { OpenSettingsContext } from './openSettings'
import type { SettingsPage } from './SettingsSidebar'

/**
 * Owns the Settings dialog: whether it's open and on which page, and the
 * `useOpenSettings()` that opens it. Opening or closing it redraws only this
 * component and the dialog; `children` were made by the parent, so the page
 * behind isn't redrawn (#201).
 */
export function SettingsDialogHost({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false)
  const [page, setPage] = useState<SettingsPage | undefined>()
  const openSettings = useCallback((next?: SettingsPage) => {
    setPage(next)
    setIsOpen(true)
  }, [])
  const close = useCallback(() => setIsOpen(false), [])

  return (
    <OpenSettingsContext.Provider value={openSettings}>
      {children}
      <SettingsDialog isOpen={isOpen} page={page} onClose={close} />
    </OpenSettingsContext.Provider>
  )
}
