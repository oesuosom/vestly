import { useState, type ReactNode } from 'react'
import { Sidebar } from './Sidebar'
import { StorageErrorBanner } from './StorageErrorBanner'
import { UnifiedImportModal } from '@/features/import/UnifiedImportModal'
import { Toast } from '@/components/ui/Toast'
import { useOpenSettings } from '@/features/settings/openSettings'

type LayoutProps = {
  children: ReactNode
}

export function Layout({ children }: LayoutProps) {
  const openSettings = useOpenSettings()
  const [importOpen, setImportOpen] = useState(false)
  const [toast, setToast] = useState<{ open: boolean; message: string }>({
    open: false,
    message: '',
  })

  return (
    <div className="flex min-h-screen bg-background">
      <Sidebar onImportClick={() => setImportOpen(true)} onOpenSettings={() => openSettings()} />
      <main className="flex-1 ml-24 pr-24 py-8">
        <StorageErrorBanner />
        {children}
      </main>

      <UnifiedImportModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        onImportDone={(msg) => setToast({ open: true, message: msg })}
      />

      <Toast
        isOpen={toast.open}
        message={toast.message}
        onClose={() => setToast({ open: false, message: '' })}
      />
    </div>
  )
}
