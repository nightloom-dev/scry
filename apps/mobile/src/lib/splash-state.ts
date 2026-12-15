import { useSyncExternalStore } from 'react'

let hidden = false
const subs = new Set<() => void>()

/** Splash is hidden (SplashScreen.hideAsync was called from the root): visible animations may start from now on. */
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
