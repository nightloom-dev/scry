import * as SecureStore from 'expo-secure-store';
import { defaultApi } from './client';
import type { TokenStore } from './storage';

export const secureTokenStore: TokenStore = {
  get: (k) => SecureStore.getItemAsync(k),
  set: (k, v) => SecureStore.setItemAsync(k, v),
  remove: (k) => SecureStore.deleteItemAsync(k),
};

/** Единственный экземпляр API приложения. */
export const api = defaultApi(secureTokenStore);
