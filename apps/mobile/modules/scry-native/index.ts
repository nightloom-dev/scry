import native from './src/native';
import type { PermissionKind, PermissionStatus, ScryNativeApi } from './src/types';

export * from './src/types';

export const ScryNative: ScryNativeApi = {
  getLaunchPayload: () => native.getLaunchPayload(),
  addLaunchListener: (cb) => native.addListener('onLaunch', cb as (e: never) => void),
  finishOverlay: () => native.finishOverlay(),
  recognizeText: (uri) => native.recognizeText(uri),
  permissions: {
    status: () => native.permissionsStatus() as Promise<Record<PermissionKind, PermissionStatus>>,
    request: (kind) => native.permissionsRequest(kind),
  },
  bubble: {
    show: (pins) => native.bubbleShow(pins),
    update: (pins) => native.bubbleUpdate(pins),
    hide: () => native.bubbleHide(),
  },
  alarm: { test: (payload) => native.alarmTest(payload) },
  push: {
    getToken: () => native.pushGetToken(),
    addTokenListener: (cb) => native.addListener('onPushToken', cb as (e: never) => void),
  },
  setSession: (s) => native.setSession(s),
};
