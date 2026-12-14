import type { AlarmPush, EntityInput, Level } from '@scry/shared';

export const LAUNCH_SOURCES = [
  'process_text',
  'share_text',
  'share_image',
  'assist',
  'clipboard',
  'tile',
  'bubble',
  'deeplink',
] as const;
export type LaunchSource = (typeof LAUNCH_SOURCES)[number];

export type ScreenText = { text: string; bounds: [l: number, t: number, r: number, b: number] };

/** Entity picked in the native assistant session (resolve input from @scry/shared). */
export type EntityRef = EntityInput;
/** Pinned bubble token: PinMessage fields without the discriminator + symbol? (label from the client cache, ADR-0013). */
export type BubbleEvent = { type: 'unpin'; mint: string } | { type: 'hidden' };
export type Pin = { mint: string; level: Level | null; incidentLevel: number; symbol?: string };
/** Onboarding test alarm: a subset of the FCM alarm payload. */
export type AlarmPayload = Partial<Omit<AlarmPush, 'type'>>;

export type LaunchPayload = {
  source: LaunchSource;
  text?: string;
  imageUri?: string;
  screen?: { packageName?: string; texts: ScreenText[]; screenshotUri?: string; capturedAt: number };
  entity?: EntityRef;
};

export const PERMISSION_KINDS = [
  'notifications',
  'overlay',
  'fullScreenIntent',
  'dnd',
  'batteryOptimization',
  'assistant',
  'tile',
] as const;
export type PermissionKind = (typeof PERMISSION_KINDS)[number];
export const PERMISSION_STATUSES = ['granted', 'denied', 'unavailable'] as const;
export type PermissionStatus = (typeof PERMISSION_STATUSES)[number];

/** Data for native HTTP calls (ack from Red Phone without JS). */
export type SessionInput = { apiBase: string; installToken: string; jwt?: string; locale: string };

export type Subscription = { remove(): void };

export interface ScryNativeApi {
  getLaunchPayload(): Promise<LaunchPayload | null>;
  addLaunchListener(cb: (p: LaunchPayload) => void): Subscription;
  finishOverlay(): void;
  /** Back in OverlayActivity (ADR-0009). Without a subscriber the sheet closes itself. */
  addOverlayBackListener(cb: () => void): Subscription;
  recognizeText(uri: string): Promise<{ text: string; bounds: number[] }[]>;
  /**
      * System chooser for a PNG (ADR-0020), without waiting for a result. `title` is the chooser title, `text` is EXTRA_TEXT.
      * Only file:// *.png inside the app cacheDir/externalCacheDir; anything else is rejected.
   */
  shareImage(fileUri: string, opts?: { title?: string; text?: string }): Promise<void>;
  permissions: {
    status(): Promise<Record<PermissionKind, PermissionStatus>>;
    request(kind: PermissionKind): Promise<void>;
  };
  bubble: {
    /** 1-5 tokens (extra ones are dropped). Without the overlay permission the promise is rejected. */
    show(pins: Pin[]): Promise<void>;
    update(pins: Pin[]): Promise<void>;
    hide(): Promise<void>;
    /** Bubble menu (ADR-0013): unpin removes the mint from the bubble and JS unpins it; hidden means the service stopped. */
    addListener(cb: (e: BubbleEvent) => void): Subscription;
  };
  alarm: { test(payload?: AlarmPayload): Promise<void> };
  push: { getToken(): Promise<string>; addTokenListener(cb: (t: string) => void): Subscription };
  setSession(s: SessionInput): Promise<void>;
}

