import { lazy, Suspense, useState } from 'react'
import type { UnifiedImportModalProps } from '@/features/import/UnifiedImportModal'

// The import window and every broker's steps (about 100 KB) load the first time it opens,
// not at start-up (#205).
const UnifiedImportModal = lazy(() =>
  import('@/features/import/UnifiedImportModal').then((m) => ({ default: m.UnifiedImportModal })),
)

/**
 * The import window, loaded on demand. Once opened it stays mounted, so closing it
 * animates as before and opening it again is instant.
 */
export function ImportModal(props: UnifiedImportModalProps) {
  const [opened, setOpened] = useState(props.isOpen)
  if (props.isOpen && !opened) setOpened(true)
  if (!opened) return null
  return (
    <Suspense fallback={null}>
      <UnifiedImportModal {...props} />
    </Suspense>
  )
}
