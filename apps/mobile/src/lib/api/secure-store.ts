import * as SecureStore from 'expo-secure-store';
import { ScryNative } from '../../../modules/scry-native';
import { apiEnv, defaultApi } from './client';
import { syncNativeSession } from './native-sync';
import type { TokenStore } from './storage';

const secureStore: TokenStore = {
  get: (k) => SecureStore.getItemAsync(k),
  set: (k, v) => SecureStore.setItemAsync(k, v),
  remove: (k) => SecureStore.deleteItemAsync(k),
};

/** Хранилище токенов; вне мока каждое изменение зеркалится в натив (setSession). */
export const secureTokenStore: TokenStore = apiEnv.mock
  ? secureStore
  : syncNativeSession(secureStore, apiEnv.baseUrl ?? 'http://10.0.2.2:3000', ScryNative.setSession);

/** Единственный экземпляр API приложения. */
export const api = defaultApi(secureTokenStore);
