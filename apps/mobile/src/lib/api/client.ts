import {
  ApiError as ApiErrorBody, AUTH_HEADER, INSTALL_HEADER, buildPath, routes,
  type RouteBody, type Session, type RouteDef, type RouteName, type RouteQuery, type RouteResponse,
} from '@scry/shared';
import { fixtures, pickFixture } from './fixtures';
import type { TokenStore } from './storage';

/** Message of the error thrown when a request hits its time limit (`isTimeout` in lib/format). */
export const TIMEOUT_MESSAGE = 'Network request failed: timeout';
const timeoutError = (cause: unknown) => new TypeError(TIMEOUT_MESSAGE, { cause });

export const INSTALL_TOKEN_KEY = 'installToken';
export const ACCESS_TOKEN_KEY = 'accessToken';
export const REFRESH_TOKEN_KEY = 'refreshToken';
/**
 * Default limit of one request, body included: the server answers every ordinary route within a few seconds (the deep X-Ray
 * budget is 4 s), so 15 s fits a slow mobile link without leaving a dead socket in "Checking" for minutes.
 */
export const REQUEST_TIMEOUT_MS = 15_000;
/**
 * Routes the server holds open on purpose, each with a margin over its own deadline: aborting earlier would turn work that
 * still finishes on the server into a network error.
 * drillSetup waits for the setup job up to 45 s; txConfirm polls 20 s plus 3 s of grace; exitPrepare stops at 20 s.
 */
export const ROUTE_TIMEOUT_MS: Partial<Record<RouteName, number>> = { drillSetup: 60_000, txConfirm: 35_000, exitPrepare: 30_000 };
/** SGT mints from Session.user (JSON array): used only for the SGT badge in the profile and the Radar hint; voting does not need SGT (ADR-0019). */
export const SGT_MINTS_KEY = 'sgtMints';

/** API error: `{error:{code,message}}` from the server; a non-JSON body gives code `http_error`; a response that does not match the schema gives `invalid_response`, a missing fixture gives `mock_missing` (both status 0); a reset session gives `session_expired` (401). */
export class ApiClientError extends Error {
  constructor(readonly code: string, message: string, readonly status: number, /** Retry-After header in seconds (429/503); absent or not a number: undefined. */ readonly retryAfterSec?: number) {
    super(message);
    this.name = 'ApiClientError';
  }
}

/** Retry-After in seconds; an HTTP date is not supported (the server sends seconds). */
export const retryAfterSec = (h: string | null) => {
  const n = h && /^\d+$/.test(h.trim()) ? Number(h) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/** 4xx (including 401): the server received the request and refused it, so this is not a transient network error. */
export const isClientError = (e: unknown): e is ApiClientError => e instanceof ApiClientError && e.status >= 400 && e.status < 500;

/** Session reset: refresh was rejected (4xx) or there is no token. A new sign-in (SIWS) is needed, retrying is pointless. */
export const SESSION_EXPIRED = 'session_expired';
export const isSessionExpired = (e: unknown): e is ApiClientError => e instanceof ApiClientError && e.code === SESSION_EXPIRED;

type Opts<N extends RouteName> = { params?: Record<string, string>; query?: RouteQuery<N>; body?: RouteBody<N> };

export type ApiConfig = {
  baseUrl: string;
  store: TokenStore;
  /** true: responses come from the @scry/shared fixtures with no network (EXPO_PUBLIC_API_MOCK=1). */
  mock?: boolean;
  fetch?: typeof fetch;
  /** Asked when fetch throws: true once the app is back in the foreground, and the request is sent once more (see `whenResumed`). */
  resumed?: () => Promise<boolean>;
};

export function createApi({ baseUrl, store, mock = false, fetch: f = fetch, resumed }: ApiConfig) {
  async function request<N extends RouteName>(name: N, opts: Opts<N> = {}): Promise<RouteResponse<N>> {
    const route: RouteDef = routes[name];
    const parse = (data: unknown) => {
      const r = route.response.safeParse(data);
      if (!r.success) throw new ApiClientError('invalid_response', `bad response for ${name}: ${r.error.message}`, 0);
      return r.data as RouteResponse<N>;
    };

    let result: RouteResponse<N>;
    if (mock) {
      if (!(name in fixtures)) throw new ApiClientError('mock_missing', `no fixture for ${name}`, 0);
      result = parse(pickFixture(name, { ...(opts.query as Record<string, string> | undefined), ...opts.params }));
    } else {
      const qs = new URLSearchParams(Object.entries(opts.query ?? {}).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString();
      const headers: Record<string, string> = {};
      if (route.body) headers['content-type'] = 'application/json';
      if (route.auth !== 'none') {
        const install = await store.get(INSTALL_TOKEN_KEY);
        if (install) headers[INSTALL_HEADER] = install;
      }
      if (route.auth === 'jwt' || route.auth === 'jwt_sgt') {
        const jwt = await store.get(ACCESS_TOKEN_KEY);
        if (jwt) headers[AUTH_HEADER] = `Bearer ${jwt}`;
      }
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), ROUTE_TIMEOUT_MS[name] ?? REQUEST_TIMEOUT_MS);
      let res: Response;
      let json: unknown;
      const send = () =>
        f(baseUrl + buildPath(route.path, opts.params) + (qs ? `?${qs}` : ''), {
          method: route.method,
          headers,
          body: route.body ? JSON.stringify(opts.body ?? {}) : undefined,
          signal: ctl.signal,
        });
      try {
        res = await send().catch(async (e: unknown) => {
          if (ctl.signal.aborted || !(await resumed?.())) throw e;
          return send();
        });
        json = await res.json().catch(() => undefined);
        // The body read swallows its own failure, so a stall mid-body shows up only here.
        if (ctl.signal.aborted) throw timeoutError(ctl.signal.reason);
      } catch (e) {
        if (ctl.signal.aborted) throw timeoutError(ctl.signal.reason);
        throw e;
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) {
        const e = ApiErrorBody.safeParse(json);
        throw e.success
          ? new ApiClientError(e.data.error.code, e.data.error.message, res.status, retryAfterSec(res.headers.get('retry-after')))
          : new ApiClientError('http_error', `HTTP ${res.status}`, res.status);
      }
      result = parse(json);
    }
    if (name === 'authInstall') await store.set(INSTALL_TOKEN_KEY, (result as { installToken: string }).installToken);
    if (name === 'siwsVerify' || name === 'authRefresh') await saveSession(store, result as Session);
    return result;
  }

  // One refresh for all concurrent 401s.
  let refreshing: Promise<void> | undefined;
  const refresh = () =>
    (refreshing ??= (async () => {
      const refreshToken = await store.get(REFRESH_TOKEN_KEY);
      if (!refreshToken) throw new ApiClientError('unauthorized', 'no refresh token', 401);
      await request('authRefresh', { body: { refreshToken } });
    })().finally(() => (refreshing = undefined)));

  /** 401 on a JWT route: one authRefresh and a retry; if the refresh is rejected (4xx), the session is reset. */
  return async function withRefresh<N extends RouteName>(name: N, opts: Opts<N> = {}): Promise<RouteResponse<N>> {
    try {
      return await request(name, opts);
    } catch (e) {
      const jwtAuth: readonly RouteDef['auth'][] = ['jwt', 'jwt_sgt'];
      if (mock || !(e instanceof ApiClientError) || e.status !== 401 || !jwtAuth.includes(routes[name].auth)) throw e;
      try {
        await refresh();
      } catch (re) {
        // Reset the session only if the server rejected the refresh (4xx), not on network errors or 5xx.
        if (isClientError(re)) {
          await clearSession(store);
          throw new ApiClientError(SESSION_EXPIRED, 'session expired, sign in again', 401);
        }
        throw e;
      }
      return request(name, opts);
    }
  };
}

const saveSession = async (store: TokenStore, s: Session) => {
  await store.set(ACCESS_TOKEN_KEY, s.accessToken);
  await store.set(REFRESH_TOKEN_KEY, s.refreshToken);
  await store.set(SGT_MINTS_KEY, JSON.stringify(s.user.sgtMints));
};

export const clearSession = async (store: TokenStore) => {
  await store.remove(ACCESS_TOKEN_KEY);
  await store.remove(REFRESH_TOKEN_KEY);
  await store.remove(SGT_MINTS_KEY);
};

/** Single source of the API address and the mock mode (api and the RPC proxy). */
export const apiEnv = { baseUrl: process.env.EXPO_PUBLIC_API_URL, mock: process.env.EXPO_PUBLIC_API_MOCK === '1' };

/** API address with a fallback (emulator -> host). */
export const apiBase = ({ baseUrl }: { baseUrl?: string } = apiEnv) => baseUrl ?? 'http://10.0.2.2:8787';

export const defaultApi = (store: TokenStore, resumed?: ApiConfig['resumed']) =>
  createApi({ baseUrl: apiBase(), store, mock: apiEnv.mock, resumed });
