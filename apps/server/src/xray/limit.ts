// Per-install request limits of the routes that spend CoinGecko credits (scry-9t0.107): the APK is public, so anyone with an install token
// could ask for random mints and burn credits. Same mechanism and answer as the quote limiter: a fixed window counted in Redis, 429
// `rate_limited` with `Retry-After`. Unlike the quote limiter it fails OPEN: these routes never depended on the auth Redis, and a Redis error
// must not take the app's main read path down (one warning per request, the request is served).
import { INSTALL_HEADER } from '@scry/shared';
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { Redis } from 'ioredis';
import { fail } from '../api/errors.js';
import { retryAfter, windowHit } from '../api/rate-limit.js';
import { sha256 } from '../auth/delete-me.js';

export type Caps = { perMinute: number; perHour: number };
/**
 * Every request of the five X-Ray routes, per install token. Honest use (apps/mobile): opening a token card is 2 requests (fast, deep) + up to
 * 2 deep re-polls + a ticker for a clone + wallet sheets, and React Query retries a failure 3 times; the positions list fires up to 20 fast
 * requests at once (MAX_VERDICTS), each retried once on error: 20 x (1 + 1) = 40 per opening. So a minute of heavy use is some tens of requests; the caps are about 3x that.
 */
export const XRAY_CAPS: Caps = { perMinute: 120, perHour: 1500 };
/**
 * The deep route, in addition to XRAY_CAPS: an uncached deep request costs many credits. A card makes 1 deep request and up to 2 re-polls 8 s
 * apart (only while the verdict is partial, and only while the card is open), plus 3 retries on errors; flicking through cards is 1 each.
 * 30 per minute is above a card every 2 s with no polls or a card every 7 s with all polls.
 */
export const DEEP_CAPS: Caps = { perMinute: 30, perHour: 300 };
/**
 * `POST /v1/resolve` (up to 8 paid calls each; the overlay opens it once per launch, retry 1: energetic use about 6 a minute) and
 * `POST /v1/resolve/quick` (the assistant chips call it on each screen read, from native code with a 1 s client timeout that does not stop the
 * server's work: energetic use about 10 a minute, 100 an hour). Caps about 3x energetic use.
 */
export const RESOLVE_CAPS: Caps = { perMinute: 20, perHour: 200 };
export const RESOLVE_QUICK_CAPS: Caps = { perMinute: 30, perHour: 300 };
/**
 * The other install-token routes, counted per install under their own names. They spend few or no paid CoinGecko calls (discover is one cached
 * answer per filter); the caps stop one token from hammering Postgres, Helius or the Redis-backed sign-in. Normal use (apps/mobile):
 * - discover: five filters, each cached 5 minutes by the client with up to 3 retries: about 5 requests in a cold minute, about 20 when the feed fails.
 * - radarToken: the app does not call it (radar data arrives inside the X-Ray answers); the cap equals the X-Ray cap so that a list of cards is not blocked.
 * - rpc: only the positions list uses the proxy, 2 getTokenAccountsByOwner calls per fetch, cached a minute and refetched after a buy, arm, exit or network switch; trades do not pass through it.
 * - siwsChallenge: one per Connect tap and one per network switch while connected; no retry.
 * - devices: one per app start, one per push-token rotation and one per tap on the alarm sensitivity control; no retry.
 * - ack: sent by the native alarm, at most 2 per ring and 3 rings per incident; no retry.
 */
export const ROUTE_CAPS = {
  discover: { perMinute: 60, perHour: 600 },
  radarToken: { perMinute: 120, perHour: 1500 },
  rpc: { perMinute: 300, perHour: 6000 },
  siwsChallenge: { perMinute: 10, perHour: 60 },
  devices: { perMinute: 30, perHour: 300 },
  ack: { perMinute: 20, perHour: 200 },
} satisfies Record<string, Caps>;
const MINUTE_S = 60;
const HOUR_S = 3600;

/**
 * `guard` (the install check) first; then the counters `<name>-min` and `<name>` of this install. Different names keep separate counters, so
 * one route can be limited twice (the deep route: general first, then its own). Without Redis settings (no auth deps) `guard` is returned as it is: it denies everything.
 */
export function installLimited(limit: { redis: Redis; prefix?: string } | undefined, name: string, caps: Caps, guard: preHandlerAsyncHookHandler): preHandlerAsyncHookHandler {
  if (!limit) return guard;
  const pre = limit.prefix ?? 'scry:';
  return async function (this: unknown, req: FastifyRequest, reply: FastifyReply) {
    await (guard as (r: FastifyRequest, p: FastifyReply) => Promise<unknown>).call(this, req, reply);
    if (reply.sent) return; // refused by the install check or by an inner limiter
    const install = req.headers[INSTALL_HEADER];
    if (typeof install !== 'string' || install.length === 0) return; // the guard let it pass without a token: nothing to count
    const ih = sha256(install).slice(0, 32); // the token is a credential: its hash names the key
    const { redis } = limit;
    try {
      for (const [key, windowS, cap] of [[`${pre}rl:${name}-min:${ih}`, MINUTE_S, caps.perMinute], [`${pre}rl:${name}:${ih}`, HOUR_S, caps.perHour]] as const) {
        if (await windowHit(redis, key, windowS) <= cap) continue; // a refused request is not counted by the later counter
        void reply.header('retry-after', String(await retryAfter(redis, key, windowS)));
        void fail(reply, 429, 'rate_limited', 'too many requests');
        return;
      }
    } catch (e) {
      // `reason`, not `err`: the logger's `err` serializer expects an Error and would drop a plain message.
      req.log.warn({ reason: e instanceof Error ? e.message : 'unknown', limiter: name }, 'request limiter: redis failed, serving');
    }
  };
}
