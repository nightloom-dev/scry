import native from './src/native';
import type { ScryNativeApi } from './src/types';

export * from './src/types';

export const ScryNative: ScryNativeApi = {
  getLaunchPayload: () => native.getLaunchPayload(),
  addLaunchListener: (cb) => native.addListener('onLaunch', cb),
  finishOverlay: () => native.finishOverlay(),
  addOverlayBackListener: (cb) => native.addListener('onOverlayBack', () => cb()),
  recognizeText: (uri) => native.recognizeText(uri),
  shareImage: (fileUri, opts) => native.shareImage(fileUri, opts),
  permissions: {
    status: () => native.permissionsStatus(),
    request: (kind) => native.permissionsRequest(kind),
  },
  bubble: {
    show: (pins) => native.bubbleShow(pins),
    update: (pins) => native.bubbleUpdate(pins),
    hide: () => native.bubbleHide(),
    addListener: (cb) => native.addListener('onBubble', cb),
  },
  alarm: { test: (payload) => native.alarmTest(payload) },
  push: {
    getToken: () => native.pushGetToken(),
    addTokenListener: (cb) => native.addListener('onPushToken', (e) => cb(e.token)),
  },
  setSession: (s) => native.setSession(s),
};
