import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
import { ScryNative } from '../../../modules/scry-native';
import { defaultApi } from './client';
import { syncNativeSession } from './native-sync';
import { whenResumed } from './resumed';
import type { TokenStore } from './storage';

const secureStore: TokenStore = {
  get: (k) => SecureStore.getItemAsync(k),
  set: (k, v) => SecureStore.setItemAsync(k, v),
  remove: (k) => SecureStore.deleteItemAsync(k),
};

/** Token store; outside the mock every change is mirrored to native (setSession). */
export const secureTokenStore: TokenStore = syncNativeSession(secureStore, ScryNative.setSession);

/** The app's only API instance. */
export const api = defaultApi(secureTokenStore, () => whenResumed(AppState));
