import { useSyncExternalStore } from 'react'

let hidden = false
const subs = new Set<() => void>()

/** Сплэш скрыт (SplashScreen.hideAsync вызван из корня): с этого момента можно запускать видимые анимации. */
export function markSplashHidden() {
  if (hidden) return
  hidden = true
  subs.forEach((f) => f())
}

export const isSplashHidden = () => hidden

export const subscribeSplash = (f: () => void) => {
  subs.add(f)
  return () => void subs.delete(f)
}

export const useSplashHidden = () => useSyncExternalStore(subscribeSplash, isSplashHidden, isSplashHidden)
