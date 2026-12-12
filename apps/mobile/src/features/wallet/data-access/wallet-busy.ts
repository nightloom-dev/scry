import { useSyncExternalStore } from 'react'

/** Общий на JS-рантайм счётчик активных connect/reauth: busy, пока count > 0. */
let count = 0
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
export const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export const isBusy = () => count > 0

/** Обернуть операцию: busy снимается в finally, вложенные/параллельные не сбрасывают его раньше времени. */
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
