/**
 * The localStorage namespace Vestly owns.
 *
 * Deliberately dependency-free: the crash-recovery screen
 * (`components/layout/RecoveryScreen.tsx`) uses these helpers, and it must keep
 * working when `storage/portfolioStore.ts` is the thing that failed. Enumerating
 * by prefix rather than listing keys means new keys are covered automatically.
 */
export const APP_KEY_PREFIX = 'ft_'

/** Every localStorage key the app owns, snapshotted so callers can mutate safely. */
export function listAppKeys(): string[] {
  const keys: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key !== null && key.startsWith(APP_KEY_PREFIX)) keys.push(key)
  }
  return keys
}

/** Remove every key the app owns. Irreversible. */
export function clearAppKeys(): void {
  listAppKeys().forEach((key) => localStorage.removeItem(key))
}
