import { useSyncExternalStore } from 'react'

/** Общий на JS-рантайм флаг: последняя попытка входа закончилась отменой/отказом в подписи (экран «Sign-in was cancelled»).
 * В сторе, а не в useState: на Seeker нативная кнопка размонтируется на время входа, локальное состояние пропало бы. */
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
