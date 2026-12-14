// Ahead-of-time `top_traders` (scry-9t0.105): a cold call takes 3-10 s at CoinGecko, so the deep X-Ray would miss its 4 s budget. Fire and forget, priority 3.
import type { CgClient } from '../cg/client.js';
import { CG_TTL } from '../cg/ttl.js';
import { NET } from './endpoints.js';
import { DEEP_SOURCE_TIMEOUT_MS } from './rules.config.js';

/** The one `top_traders` request: the deep slot and the prefetch use it, so both share one cache key and one in-flight call. */
export const topTradersRequest = (mint: string) => ({
  path: `${NET}/tokens/${mint}/top_traders`,
  query: { traders: 50, sort: 'realized_pnl_usd_desc', include_address_label: true } as Record<string, string | number | boolean>,
  ttlSec: CG_TTL.topTraders,
});

/**
 * Asks for `top_traders` of these mints without waiting: priority 3 (the governor refuses it first), the call is not awaited and a refusal or failure is swallowed.
 * A cached answer or a call already in flight costs nothing (`CgClient.get` returns the cache or joins the flight).
 */
export function prefetchTopTraders(cg: Pick<CgClient, 'get'>, mints: Iterable<string>): void {
  for (const mint of new Set(mints)) {
    try {
      const q = topTradersRequest(mint);
      void cg.get(q.path, q.query, { ttlSec: q.ttlSec, priority: 3, timeoutMs: DEEP_SOURCE_TIMEOUT_MS }).catch(() => {});
    } catch { /* never affects the response it rides on */ }
  }
}
