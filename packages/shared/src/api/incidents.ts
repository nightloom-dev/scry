// Devices, incidents, FCM payloads, live streams.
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
  savedUsd: z.number().nullable(), // computed by SCRY, an estimate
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
 * FCM data payload: all values are strings (an FCM data limit). It is parsed natively in
 * ScryMessagingService without JS, so the fields are flat.
 */
export const AlarmPush = z.object({
  type: z.literal('alarm'),
  incidentId: z.string(),
  level: z.enum(['1', '2', '3']),
  mint: Address,
  symbol: z.string(),
  logoUrl: z.string().optional(),
  reason: z.string(), // already-localized main reason
  status: z.enum(['auto_executed', 'manual_needed']),
  statusText: z.string(), // "Auto-exit executed in 1.4 s · saved $16"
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
 * Push without a call (ADR-0022): L1 is a silent notification in the notification shade only, L2 is a heads-up with an exit button.
 * A call (`alarm`) for the same incident dismisses the notification.
 */
export const NoticePush = z.object({
  type: z.literal('notice'),
  incidentId: z.string(),
  level: z.enum(['1', '2']),
  style: z.enum(['quiet', 'headsup']),
  mint: Address,
  symbol: z.string(),
  logoUrl: z.string().optional(),
  reason: z.string(), // already-localized main reason: "Insiders are selling now"
  detail: z.string().optional(), // already-localized second line: "Early buyers sold 9% in 10 min. Guard is call-only."
  exit: z.enum(['0', '1']), // '1': show "Exit 100%" (the user has a position and can exit)
  cluster: Cluster,
  drill: z.enum(['0', '1']),
});
export const Push = z.discriminatedUnion('type', [AlarmPush, NoticePush, WidgetPush]);

/** WS /v1/live?pool=&token= (live flow). */
export const LiveMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('trade'), at: IsoTime, side: z.enum(['buy', 'sell']), usd: z.number(), wallet: Address, insider: z.boolean(), tx: z.string() }),
  z.object({ type: z.literal('stats'), buyers5m: z.number().int(), sellers5m: z.number().int(), buyUsd5m: z.number(), sellUsd5m: z.number() }),
  z.object({ type: z.literal('price'), at: IsoTime, usd: z.number() }),
]);
/** WS /v1/live/pins: statuses of pinned tokens for the bubble. */
export const PinMessage = z.object({ type: z.literal('pin'), mint: Address, level: Level.nullable(), incidentLevel: z.number().int().min(0).max(3) });

export type Incident = z.infer<typeof Incident>;
export type IncidentDetail = z.infer<typeof IncidentDetail>;
export type AlarmPush = z.infer<typeof AlarmPush>;
export type NoticePush = z.infer<typeof NoticePush>;
export type LiveMessage = z.infer<typeof LiveMessage>;
