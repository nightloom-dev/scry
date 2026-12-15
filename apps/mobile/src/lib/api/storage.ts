// Token storage behind a small interface: expo-secure-store in the app, a Map in tests.
export interface TokenStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Push the current session to native again (only the syncNativeSession wrapper has it). */
  sync?(): Promise<void>;
}

export const memoryStore = (): TokenStore => {
  const m = new Map<string, string>();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v), remove: async (k) => void m.delete(k) };
};
