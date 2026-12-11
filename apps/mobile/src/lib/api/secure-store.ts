import * as SecureStore from 'expo-secure-store';
import type { TokenStore } from './storage';

export const secureTokenStore: TokenStore = {
  get: (k) => SecureStore.getItemAsync(k),
  set: (k, v) => SecureStore.setItemAsync(k, v),
};
