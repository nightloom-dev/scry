import { useSyncExternalStore } from 'react'

/** Flag shared across the JS runtime: the last sign-in attempt was cancelled or the user declined to sign ("Sign-in was cancelled" screen).
 * Kept in a store, not useState: on Seeker the native button unmounts during sign-in, so local state would be lost. */
let declined = false
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export const isDeclined = () => declined
export function setDeclined(v: boolean) {
  if (declined === v) return
  declined = v
  listeners.forEach((l) => l())
}
export const useWalletDeclined = () => useSyncExternalStore(subscribe, isDeclined)
export { subscribe as subscribeDeclined }
