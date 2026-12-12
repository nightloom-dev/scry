import * as SecureStore from 'expo-secure-store';
import { ScryNative } from '../../../modules/scry-native';
import { defaultApi } from './client';
import { syncNativeSession } from './native-sync';
import type { TokenStore } from './storage';

const secureStore: TokenStore = {
  get: (k) => SecureStore.getItemAsync(k),
  set: (k, v) => SecureStore.setItemAsync(k, v),
  remove: (k) => SecureStore.deleteItemAsync(k),
};

/** Хранилище токенов; вне мока каждое изменение зеркалится в натив (setSession). */
export const secureTokenStore: TokenStore = syncNativeSession(secureStore, ScryNative.setSession);

/** Единственный экземпляр API приложения. */
export const api = defaultApi(secureTokenStore);
