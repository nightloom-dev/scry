// API v1 route table: the single source for the client (apps/mobile) and the server (apps/server).
// Path parameters are written `:name`. The server response is validated with `response`; errors are ApiError.
import { z } from 'zod';
import * as A from './auth';
import * as C from './community';
import { Ok } from './common';
import * as I from './incidents';
import * as T from './trade';
import * as X from './xray';

export type AuthKind = 'none' | 'install' | 'jwt' | 'jwt_sgt' | 'refresh';
export type RouteDef = {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  auth: AuthKind;
  query?: z.ZodType;
  body?: z.ZodType;
  response: z.ZodType;
};

const Empty = z.object({});

export const routes = {
  authInstall: { method: 'POST', path: '/v1/auth/install', auth: 'none', body: A.InstallRequest, response: A.InstallResponse },
  siwsChallenge: { method: 'GET', path: '/v1/auth/siws/challenge', auth: 'install', query: A.SiwsChallengeQuery, response: A.SiwsInput },
  siwsVerify: { method: 'POST', path: '/v1/auth/siws/verify', auth: 'install', body: A.SiwsVerifyRequest, response: A.Session },
  authRefresh: { method: 'POST', path: '/v1/auth/refresh', auth: 'refresh', body: A.RefreshRequest, response: A.Session },

  resolve: { method: 'POST', path: '/v1/resolve', auth: 'install', body: X.ResolveRequest, response: X.ResolveResponse },
  resolveQuick: { method: 'POST', path: '/v1/resolve/quick', auth: 'install', body: X.ResolveQuickRequest, response: X.ResolveQuickResponse },
  xrayToken: { method: 'GET', path: '/v1/xray/token/:mint', auth: 'install', query: X.XrayTokenQuery, response: X.XrayTokenResponse },
  xrayTokenDeep: { method: 'GET', path: '/v1/xray/token/:mint/deep', auth: 'install', query: X.XrayTokenQuery, response: X.XrayTokenResponse },
  xrayTicker: { method: 'GET', path: '/v1/xray/ticker/:symbol', auth: 'install', response: X.XrayTickerResponse },
  xrayWallet: { method: 'GET', path: '/v1/xray/wallet/:address', auth: 'install', query: X.XrayWalletQuery, response: X.XrayWalletResponse },
  xrayRwa: { method: 'GET', path: '/v1/xray/rwa/:query', auth: 'install', query: X.XrayRwaQuery, response: X.XrayRwaResponse },

  tradeQuote: { method: 'POST', path: '/v1/trade/quote', auth: 'jwt', body: T.TradeQuoteRequest, response: T.TradeQuoteResponse },
  exitPrepare: { method: 'POST', path: '/v1/exit/prepare', auth: 'jwt', body: T.ExitPrepareRequest, response: T.ExitPrepareResponse },
  guardPrepare: { method: 'POST', path: '/v1/guards/prepare', auth: 'jwt', body: T.GuardPrepareRequest, response: T.GuardPrepareResponse },
  guardUpdatePrepare: { method: 'POST', path: '/v1/guards/:id/update/prepare', auth: 'jwt', body: T.GuardUpdateRequest, response: T.GuardPrepareResponse },
  guardCancelPrepare: { method: 'POST', path: '/v1/guards/:id/cancel/prepare', auth: 'jwt', body: Empty, response: T.GuardPrepareResponse },
  guards: { method: 'GET', path: '/v1/guards', auth: 'jwt', query: T.GuardsQuery, response: T.GuardsResponse },
  // ADR-0015: a repeat with the same signature returns 200 with the current status and the same refId.
  txConfirm: { method: 'POST', path: '/v1/tx/confirm', auth: 'jwt', body: T.TxConfirmRequest, response: T.TxConfirmResponse },

  devices: { method: 'POST', path: '/v1/devices', auth: 'install', body: I.DeviceRequest, response: Ok },
  incidents: { method: 'GET', path: '/v1/incidents', auth: 'jwt', response: I.IncidentsResponse },
  incident: { method: 'GET', path: '/v1/incidents/:id', auth: 'jwt', response: I.IncidentDetail },
  // ADR-0007: the ack is sent by native code from a killed process, so it uses installToken; the server checks that the incident was addressed to this device.
  incidentAck: { method: 'POST', path: '/v1/incidents/:id/ack', auth: 'install', body: I.IncidentAckRequest, response: Ok },

  discover: { method: 'GET', path: '/v1/discover', auth: 'install', query: C.DiscoverQuery, response: C.DiscoverResponse },
  radarVote: { method: 'POST', path: '/v1/radar/votes', auth: 'jwt', body: C.RadarVoteRequest, response: C.RadarVoteResponse },
  radarToken: { method: 'GET', path: '/v1/radar/token/:mint', auth: 'install', response: X.RadarSummary },
  receipt: { method: 'POST', path: '/v1/receipts', auth: 'jwt', body: C.ReceiptRequest, response: C.ReceiptResponse },
  skrStatus: { method: 'GET', path: '/v1/skr/status', auth: 'jwt', response: C.SkrStatusResponse },
  skrTipPrepare: { method: 'POST', path: '/v1/skr/tip/prepare', auth: 'jwt', body: C.SkrTipRequest, response: C.SkrPrepareResponse },
  skrPurchasePrepare: { method: 'POST', path: '/v1/skr/purchase/prepare', auth: 'jwt', body: C.SkrPurchaseRequest, response: C.SkrPrepareResponse },
  drillSetup: { method: 'POST', path: '/v1/drill/setup', auth: 'jwt', body: C.DrillSetupRequest, response: C.DrillSetupResponse },
  drillStart: { method: 'POST', path: '/v1/drill/:id/start', auth: 'jwt', body: Empty, response: C.DrillResponse },
  drill: { method: 'GET', path: '/v1/drill/:id', auth: 'jwt', response: C.DrillResponse },
  deleteMe: { method: 'DELETE', path: '/v1/me', auth: 'jwt', response: Ok },
} as const satisfies Record<string, RouteDef>;

export type Routes = typeof routes;
export type RouteName = keyof Routes;
export type RouteResponse<N extends RouteName> = z.infer<Routes[N]['response']>;
export type RouteBody<N extends RouteName> = Routes[N] extends { body: z.ZodType } ? z.infer<Routes[N]['body']> : never;
export type RouteQuery<N extends RouteName> = Routes[N] extends { query: z.ZodType } ? z.input<Routes[N]['query']> : never;

/** Substitutes `:params` into the route path (URL-encoded). */
export function buildPath(path: string, params: Record<string, string> = {}): string {
  return path.replace(/:(\w+)/g, (_, k: string) => {
    const v = params[k];
    if (v === undefined) throw new Error(`missing path param :${k} in ${path}`);
    return encodeURIComponent(v);
  });
}

/** WebSocket endpoints: messages are LiveMessage / PinMessage. The JSON-RPC proxy `POST /v1/rpc/:cluster` has no schema. */
export const wsRoutes = {
  live: { path: '/v1/live', auth: 'install', message: I.LiveMessage },
  livePins: { path: '/v1/live/pins', auth: 'jwt', message: I.PinMessage },
} as const;
export const RPC_PATH = '/v1/rpc/:cluster';
export const RPC_METHODS = [
  'getLatestBlockhash', 'getAccountInfo', 'getMultipleAccounts', 'getBalance',
  'getTokenAccountsByOwner', 'getSignatureStatuses', 'simulateTransaction',
] as const;
