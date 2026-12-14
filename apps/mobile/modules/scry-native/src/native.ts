import { requireNativeModule } from 'expo';

import type { BubbleEvent, LaunchPayload, Pin, SessionInput, PermissionKind, PermissionStatus } from './types';

// Flat native module; index.ts builds the nested API from it.
export type RawScryNative = {
  getLaunchPayload(): Promise<LaunchPayload | null>;
  finishOverlay(): void;
  recognizeText(uri: string): Promise<{ text: string; bounds: number[] }[]>;
  shareImage(fileUri: string, opts?: { title?: string; text?: string }): Promise<void>;
  permissionsStatus(): Promise<Record<PermissionKind, PermissionStatus>>;
  permissionsRequest(kind: PermissionKind): Promise<void>;
  bubbleShow(pins: Pin[]): Promise<void>;
  bubbleUpdate(pins: Pin[]): Promise<void>;
  bubbleHide(): Promise<void>;
  alarmTest(payload?: unknown): Promise<void>;
  pushGetToken(): Promise<string>;
  setSession(s: SessionInput): Promise<void>;
  addListener(event: 'onLaunch', cb: (e: LaunchPayload) => void): { remove(): void };
  addListener(event: 'onOverlayBack', cb: () => void): { remove(): void };
  addListener(event: 'onBubble', cb: (e: BubbleEvent) => void): { remove(): void };
  addListener(event: 'onPushToken', cb: (e: { token: string }) => void): { remove(): void };
};

export default requireNativeModule<RawScryNative>('ScryNative');
