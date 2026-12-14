import { useSyncExternalStore } from 'react'

/** Per-JS-runtime flag: the last sign-in attempt ended with a cancellation or a signature decline ("Sign-in was cancelled" screen).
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
