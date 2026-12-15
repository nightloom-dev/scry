import { useSyncExternalStore } from 'react'

/** Counter, shared across the JS runtime, of active connect/reauth calls: busy while count > 0. */
let count = 0
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
export const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export const isBusy = () => count > 0

/** Wrap an operation: busy is released in finally; nested or parallel calls do not clear it early. */
export async function withBusy<T>(op: () => Promise<T>): Promise<T> {
  count++
  emit()
  try {
    return await op()
  } finally {
    count--
    emit()
  }
}

export const useWalletBusy = () => useSyncExternalStore(subscribe, isBusy)
