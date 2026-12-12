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

/** Сущность, выбранная в нативной сессии ассистента (вход резолва из @scry/shared). */
export type EntityRef = EntityInput;
/** Закреплённый токен пузыря (§4.3.4): поля PinMessage без дискриминатора + symbol? (подпись из кэша клиента, ADR-0013). */
export type BubbleEvent = { type: 'unpin'; mint: string } | { type: 'hidden' };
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
  'tile',
] as const;
export type PermissionKind = (typeof PERMISSION_KINDS)[number];
export const PERMISSION_STATUSES = ['granted', 'denied', 'unavailable'] as const;
export type PermissionStatus = (typeof PERMISSION_STATUSES)[number];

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
  /**
   * Системный чузер для PNG (ADR-0020), без ожидания результата. `title` — заголовок чузера, `text` — EXTRA_TEXT.
   * Только file:// *.png внутри cacheDir/externalCacheDir приложения; иное — отказ.
   */
  shareImage(fileUri: string, opts?: { title?: string; text?: string }): Promise<void>;
  permissions: {
    status(): Promise<Record<PermissionKind, PermissionStatus>>;
    request(kind: PermissionKind): Promise<void>;
  };
  bubble: {
    /** 1–5 токенов (лишние отбрасываются). Без права overlay промис отклоняется. */
    show(pins: Pin[]): Promise<void>;
    update(pins: Pin[]): Promise<void>;
    hide(): Promise<void>;
    /** Меню пузыря (ADR-0013): unpin — mint убран из пузыря, JS снимает закрепление; hidden — сервис остановлен. */
    addListener(cb: (e: BubbleEvent) => void): Subscription;
  };
  alarm: { test(payload?: AlarmPayload): Promise<void> };
  push: { getToken(): Promise<string>; addTokenListener(cb: (t: string) => void): Subscription };
  setSession(s: SessionInput): Promise<void>;
}

