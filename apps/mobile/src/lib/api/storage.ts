// Хранилище токенов за маленьким интерфейсом (§4.14): в приложении — expo-secure-store, в тестах — Map.
export interface TokenStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Повторно отправить текущую сессию в натив (есть только у обёртки syncNativeSession). */
  sync?(): Promise<void>;
}

export const memoryStore = (): TokenStore => {
  const m = new Map<string, string>();
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => void m.set(k, v), remove: async (k) => void m.delete(k) };
};
