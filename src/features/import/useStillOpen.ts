import { useCallback, useEffect, useRef } from 'react'

/**
 * Whether the import is still on screen, for work that waits for a request
 * before it saves: closing the window meanwhile cancels the import, so check
 * this after the wait and save nothing when it's false.
 */
export function useStillOpen(): () => boolean {
  const open = useRef(false)
  useEffect(() => {
    open.current = true
    return () => { open.current = false }
  }, [])
  return useCallback(() => open.current, [])
}
