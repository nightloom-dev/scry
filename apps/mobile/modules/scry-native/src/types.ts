import type { AlarmPush, EntityInput, Level } from '@scry/shared';

export type LaunchSource =
  | 'process_text'
  | 'share_text'
  | 'share_image'
  | 'assist'
  | 'clipboard'
  | 'tile'
  | 'bubble'
  | 'deeplink';

export type ScreenText = { text: string; bounds: [l: number, t: number, r: number, b: number] };

/** Сущность, выбранная в нативной сессии ассистента (вход резолва из @scry/shared). */
export type EntityRef = EntityInput;
/** Закреплённый токен пузыря (§4.3.4), поля как у PinMessage без дискриминатора. */
export type Pin = { mint: string; level: Level | null; incidentLevel: number; symbol?: string };
/** Тестовая тревога онбординга — подмножество FCM-payload'а тревоги. */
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
] as const;
export type PermissionKind = (typeof PERMISSION_KINDS)[number];
export type PermissionStatus = 'granted' | 'denied' | 'unavailable';

/** Данные для нативных HTTP-вызовов (ack из Red Phone без JS, §4.10 п.7). */
export type SessionInput = { apiBase: string; installToken: string; jwt?: string; locale: string };

export type Subscription = { remove(): void };

export interface ScryNativeApi {
  getLaunchPayload(): Promise<LaunchPayload | null>;
  addLaunchListener(cb: (p: LaunchPayload) => void): Subscription;
  finishOverlay(): void;
  /** «Назад» в OverlayActivity (ADR-0009). Без подписчика шторка закрывается сама. */
  addOverlayBackListener(cb: () => void): Subscription;
  recognizeText(uri: string): Promise<{ text: string; bounds: number[] }[]>;
  permissions: {
    status(): Promise<Record<PermissionKind, PermissionStatus>>;
    request(kind: PermissionKind): Promise<void>;
  };
  bubble: {
    /** 1–5 токенов (лишние отбрасываются). Без права overlay промис отклоняется. */
    show(pins: Pin[]): Promise<void>;
    update(pins: Pin[]): Promise<void>;
    hide(): Promise<void>;
    /** «Открепить» из долгого тапа: mint убран из пузыря, JS снимает закрепление. */
    addUnpinListener(cb: (mint: string) => void): Subscription;
  };
  alarm: { test(payload?: AlarmPayload): Promise<void> };
  push: { getToken(): Promise<string>; addTokenListener(cb: (t: string) => void): Subscription };
  setSession(s: SessionInput): Promise<void>;
}

