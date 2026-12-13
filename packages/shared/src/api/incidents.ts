// Устройства, инциденты, FCM payload, живые потоки. SPEC §4.10 (345-360), §7.6 (833-838), §4.6, §4.3.4.
import { z } from 'zod';
import { Address, Cluster, I18n, IsoTime, Level, PricePoint, Sensitivity, Signature } from './common';

export const DeviceRequest = z.object({
  fcmToken: z.string().min(1),
  locale: z.string(),
  sensitivity: Sensitivity,
  appVersion: z.string(),
});

export const CallStatus = z.enum(['pending', 'answered', 'declined', 'missed']);
export const Incident = z.object({
  id: z.string(),
  mint: Address,
  symbol: z.string().nullable(),
  level: z.number().int().min(1).max(3),
  signal: z.string(), // S1…S8
  status: z.enum(['open', 'auto_executed', 'manual_needed', 'resolved']),
  drill: z.boolean(),
  cluster: Cluster,
  headline: I18n,
  executionTx: Signature.nullable(),
  savedUsd: z.number().nullable(), // вычисление SCRY, estimate
  call: CallStatus.nullable(),
  createdAt: IsoTime,
});
export const IncidentEvent = z.object({
  at: IsoTime,
  kind: z.enum(['signal', 'attribution', 'tx', 'call', 'ack']),
  text: I18n,
  tx: Signature.nullable(),
});
export const IncidentsResponse = z.object({ incidents: z.array(Incident) });
export const IncidentDetail = Incident.extend({ events: z.array(IncidentEvent), chart: z.array(PricePoint) });
export const IncidentAckRequest = z.object({ action: z.enum(['answer', 'decline', 'exit_100', 'exit_50', 'dismiss', 'missed']) });

/**
 * FCM data payload (§4.10): все значения — строки (ограничение FCM data). Разбирается нативно в
 * ScryMessagingService без JS, поэтому поля плоские.
 */
export const AlarmPush = z.object({
  type: z.literal('alarm'),
  incidentId: z.string(),
  level: z.enum(['1', '2', '3']),
  mint: Address,
  symbol: z.string(),
  logoUrl: z.string().optional(),
  reason: z.string(), // уже локализованная главная причина
  status: z.enum(['auto_executed', 'manual_needed']),
  statusText: z.string(), // «Auto-exit executed in 1.4 s · saved $16»
  tts: z.string(),
  signature: z.string().optional(),
  cluster: Cluster,
  drill: z.enum(['0', '1']),
});
export const WidgetPush = z.object({
  type: z.literal('widget'),
  armed: z.string(),
  heartbeatAt: z.string(),
  lastEvent: z.string().optional(),
});
/**
 * Пуш без звонка (ADR-0022, SPEC §7.4): L1 — тихое уведомление только в шторке, L2 — heads-up с кнопкой выхода.
 * Звонок (`alarm`) по тому же инциденту снимает уведомление.
 */
export const NoticePush = z.object({
  type: z.literal('notice'),
  incidentId: z.string(),
  level: z.enum(['1', '2']),
  style: z.enum(['quiet', 'headsup']),
  mint: Address,
  symbol: z.string(),
  logoUrl: z.string().optional(),
  reason: z.string(), // уже локализованная главная причина: «Insiders are selling now»
  detail: z.string().optional(), // уже локализованная вторая строка: «Early buyers sold 9% in 10 min. Guard is call-only.»
  exit: z.enum(['0', '1']), // '1' — показать «Exit 100%» (у пользователя есть позиция, выход возможен)
  cluster: Cluster,
  drill: z.enum(['0', '1']),
});
export const Push = z.discriminatedUnion('type', [AlarmPush, NoticePush, WidgetPush]);

/** WS /v1/live?pool=&token= (§4.6 «Живой поток»). */
export const LiveMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('trade'), at: IsoTime, side: z.enum(['buy', 'sell']), usd: z.number(), wallet: Address, insider: z.boolean(), tx: z.string() }),
  z.object({ type: z.literal('stats'), buyers5m: z.number().int(), sellers5m: z.number().int(), buyUsd5m: z.number(), sellUsd5m: z.number() }),
  z.object({ type: z.literal('price'), at: IsoTime, usd: z.number() }),
]);
/** WS /v1/live/pins — статусы закреплённых токенов для пузыря (§4.3.4). */
export const PinMessage = z.object({ type: z.literal('pin'), mint: Address, level: Level.nullable(), incidentLevel: z.number().int().min(0).max(3) });

export type Incident = z.infer<typeof Incident>;
export type IncidentDetail = z.infer<typeof IncidentDetail>;
export type AlarmPush = z.infer<typeof AlarmPush>;
export type NoticePush = z.infer<typeof NoticePush>;
export type LiveMessage = z.infer<typeof LiveMessage>;
