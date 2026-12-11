import { requireNativeModule } from 'expo';

import type { LaunchPayload } from './types';

// Плоский нативный модуль; index.ts собирает из него вложенный API §4.2.
export type RawScryNative = {
  getLaunchPayload(): Promise<LaunchPayload | null>;
  finishOverlay(): void;
  recognizeText(uri: string): Promise<{ text: string; bounds: number[] }[]>;
  permissionsStatus(): Promise<Record<string, string>>;
  permissionsRequest(kind: string): Promise<void>;
  bubbleShow(pins: unknown[]): Promise<void>;
  bubbleUpdate(pins: unknown[]): Promise<void>;
  bubbleHide(): Promise<void>;
  alarmTest(payload?: unknown): Promise<void>;
  pushGetToken(): Promise<string>;
  setSession(s: unknown): Promise<void>;
  addListener(event: 'onLaunch' | 'onPushToken', cb: (e: never) => void): { remove(): void };
};

export default requireNativeModule<RawScryNative>('ScryNative');
