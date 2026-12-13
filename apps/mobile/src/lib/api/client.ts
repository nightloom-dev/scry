import {
  ApiError as ApiErrorBody, AUTH_HEADER, INSTALL_HEADER, buildPath, routes,
  type RouteBody, type Session, type RouteDef, type RouteName, type RouteQuery, type RouteResponse,
} from '@scry/shared';
import { fixtures, pickFixture } from './fixtures';
import type { TokenStore } from './storage';

export const INSTALL_TOKEN_KEY = 'installToken';
export const ACCESS_TOKEN_KEY = 'accessToken';
export const REFRESH_TOKEN_KEY = 'refreshToken';
/** Минты SGT из Session.user (JSON-массив): только плашка SGT в профиле и подсказка Radar; голосу SGT не нужен (ADR-0019). */
export const SGT_MINTS_KEY = 'sgtMints';

/** Ошибка API: `{error:{code,message}}` от сервера; не-JSON тело — code `http_error`; ответ не по схеме — `invalid_response`, нет фикстуры — `mock_missing` (оба status 0); сессия сброшена — `session_expired` (401). */
export class ApiClientError extends Error {
  constructor(readonly code: string, message: string, readonly status: number, /** Заголовок Retry-After, секунды (429/503); нет или не число — undefined. */ readonly retryAfterSec?: number) {
    super(message);
    this.name = 'ApiClientError';
  }
}

/** Retry-After в секундах; дата HTTP не поддерживается (сервер шлёт секунды). */
export const retryAfterSec = (h: string | null) => {
  const n = h && /^\d+$/.test(h.trim()) ? Number(h) : NaN;
  return Number.isFinite(n) ? n : undefined;
};

/** 4xx (включая 401): сервер получил запрос и отказал — не временная сеть. */
export const isClientError = (e: unknown): e is ApiClientError => e instanceof ApiClientError && e.status >= 400 && e.status < 500;

/** Сессия сброшена: refresh отвергнут (4xx) или токена нет — нужен новый вход (SIWS), повтор бессмыслен. */
export const SESSION_EXPIRED = 'session_expired';
export const isSessionExpired = (e: unknown): e is ApiClientError => e instanceof ApiClientError && e.code === SESSION_EXPIRED;

type Opts<N extends RouteName> = { params?: Record<string, string>; query?: RouteQuery<N>; body?: RouteBody<N> };

export type ApiConfig = {
  baseUrl: string;
  store: TokenStore;
  /** true → ответы из фикстур @scry/shared без сети (EXPO_PUBLIC_API_MOCK=1, A-17). */
  mock?: boolean;
  fetch?: typeof fetch;
};

export function createApi({ baseUrl, store, mock = false, fetch: f = fetch }: ApiConfig) {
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
      const res = await f(baseUrl + buildPath(route.path, opts.params) + (qs ? `?${qs}` : ''), {
        method: route.method,
        headers,
        body: route.body ? JSON.stringify(opts.body ?? {}) : undefined,
      });
      const json: unknown = await res.json().catch(() => undefined);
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

  // Один refresh на все одновременные 401 (§4.14).
  let refreshing: Promise<void> | undefined;
  const refresh = () =>
    (refreshing ??= (async () => {
      const refreshToken = await store.get(REFRESH_TOKEN_KEY);
      if (!refreshToken) throw new ApiClientError('unauthorized', 'no refresh token', 401);
      await request('authRefresh', { body: { refreshToken } });
    })().finally(() => (refreshing = undefined)));

  /** 401 на маршруте с JWT → один authRefresh и повтор; не вышло — сессия сброшена. */
  return async function withRefresh<N extends RouteName>(name: N, opts: Opts<N> = {}): Promise<RouteResponse<N>> {
    try {
      return await request(name, opts);
    } catch (e) {
      const jwtAuth: readonly RouteDef['auth'][] = ['jwt', 'jwt_sgt'];
      if (mock || !(e instanceof ApiClientError) || e.status !== 401 || !jwtAuth.includes(routes[name].auth)) throw e;
      try {
        await refresh();
      } catch (re) {
        // Сессию сбрасываем только если сервер отверг refresh (4xx), не на сеть/5xx.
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

/** Единственный источник адреса API и режима мока (api и RPC-прокси). */
export const apiEnv = { baseUrl: process.env.EXPO_PUBLIC_API_URL, mock: process.env.EXPO_PUBLIC_API_MOCK === '1' };

/** Адрес API с запасным значением (эмулятор → хост). */
export const apiBase = ({ baseUrl }: { baseUrl?: string } = apiEnv) => baseUrl ?? 'http://10.0.2.2:3000';

export const defaultApi = (store: TokenStore) =>
  createApi({ baseUrl: apiBase(), store, mock: apiEnv.mock });
