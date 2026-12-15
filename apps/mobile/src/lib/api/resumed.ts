/** The part of react-native AppState this needs (injected, so the logic runs in tests without the native module). */
export type AppStateLike = {
  currentState?: string | null;
  addEventListener: (type: 'change', listener: (state: string) => void) => { remove: () => void };
};

/** How long a failed request waits for the app to come back on screen. */
export const RESUME_WAIT_MS = 5000;
/** Pause after the app is active again: the system lifts its network block a moment after the activity resumes. */
export const RESUME_SETTLE_MS = 250;

/**
 * Resolves true once the app is in the foreground again, false when it already is there or does not return in time
 * (`ApiConfig.resumed`). Android 15 blocks the network of an app that is behind another activity, so the request made
 * right after a wallet returns fails at once; the client sends it again after this resolves true.
 */
export function whenResumed(app: AppStateLike): Promise<boolean> {
  if (app.currentState === 'active') return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (back: boolean) => {
      clearTimeout(timer);
      sub.remove();
      if (back) setTimeout(() => resolve(true), RESUME_SETTLE_MS);
      else resolve(false);
    };
    const timer = setTimeout(() => finish(false), RESUME_WAIT_MS);
    const sub = app.addEventListener('change', (state) => { if (state === 'active') finish(true); });
  });
}
