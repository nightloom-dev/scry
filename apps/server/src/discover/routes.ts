// GET /v1/discover (SPEC 5.10): five feeds, one cached answer per filter shared by all users, single-flight on a miss.
import { routes, type DiscoverResponse } from '@scry/shared';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { fail, within } from '../api/errors.js';
import { CACHE_READ_TIMEOUT_MS, CgError, type CgCache, type CgClient } from '../cg/client.js';
import type { DexIds } from '../xray/rules.config.js';
import { DISCOVER_CACHE_PREFIX, DISCOVER_DEADLINE_MS, FEED_TTL_SEC, INCOMPLETE_FEED_TTL_SEC } from './discover.config.js';
import { prefetchTopTraders } from '../xray/prefetch.js';
import { DISCOVER_PREFETCH_MAX } from '../xray/rules.config.js';
import { cleanGainers, fresh, lpDumps, radar, stocks, type Ctx, type Feed } from './filters.js';
import { emptyStore, StoreError, type DiscoverStore } from './store.js';

type Filter = DiscoverResponse['filter'];
const FEEDS: Record<Filter, (c: Ctx) => Promise<Feed>> = { fresh, lp_dumps: lpDumps, clean_gainers: cleanGainers, stocks, radar };
const r = routes.discover;
const itemSchema = r.response.shape.items.element;

export interface DiscoverOpts {
  cg?: CgClient; auth: preHandlerAsyncHookHandler; cache?: CgCache; store?: DiscoverStore; dexIds?: DexIds; now?: () => number;
  /** How long one request waits for a feed being built (default DISCOVER_DEADLINE_MS). */
  deadlineMs?: number;
}

export async function discoverRoutes(app: FastifyInstance, opts: DiscoverOpts) {
  const now = opts.now ?? Date.now;
  const flights = new Map<Filter, Promise<DiscoverResponse>>();
  const key = (f: Filter) => DISCOVER_CACHE_PREFIX + f;

  async function cached(f: Filter): Promise<DiscoverResponse | undefined> {
    try {
      const hit = await (opts.cache && within(opts.cache.get(key(f)), CACHE_READ_TIMEOUT_MS));
      const parsed = hit ? r.response.safeParse(JSON.parse(hit)) : undefined;
      return parsed?.success && parsed.data.filter === f ? parsed.data : undefined; // broken, slow or foreign cache = miss
    } catch { return undefined; }
  }

  async function build(f: Filter): Promise<DiscoverResponse> {
    const hit = await cached(f);
    if (hit) return hit;
    const feed = await FEEDS[f]({ cg: opts.cg!, store: opts.store ?? emptyStore, dexIds: opts.dexIds ?? {}, now });
    const body = r.response.parse({
      filter: f, items: feed.items.filter((i) => itemSchema.safeParse(i).success),
      updatedAt: new Date(feed.fetched.length ? Math.min(...feed.fetched.map(Date.parse)) : now()).toISOString(),
    });
    if (opts.cg) prefetchTopTraders(opts.cg, body.items.slice(0, DISCOVER_PREFETCH_MAX).map((i) => i.mint)); // the cards are opened next: top_traders is slow when cold
    // a fully answered feed is shared for its filter's period; a degraded one only for INCOMPLETE_FEED_TTL_SEC, so a failing source is not hammered
    const ttlSec = feed.complete ? FEED_TTL_SEC[f] : INCOMPLETE_FEED_TTL_SEC;
    if (opts.cache) void Promise.resolve().then(() => opts.cache!.set(key(f), JSON.stringify(body), 'PX', ttlSec * 1000)).catch(() => {});
    return body;
  }

  app.get(r.path, { preHandler: opts.auth }, async (req, reply) => {
    const q = r.query.safeParse(req.query);
    if (!q.success) return fail(reply, 400, 'invalid_query', 'invalid query');
    if (!opts.cg) return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
    const f = q.data.filter;
    let p = flights.get(f);
    if (!p) { p = build(f).finally(() => flights.delete(f)); flights.set(f, p); }
    try {
      // the flight is shared and keeps building after the deadline: this request stops waiting, the next one finds the cache
      return reply.send(await within(p, opts.deadlineMs ?? DISCOVER_DEADLINE_MS, () => new CgError('timeout', 'discover deadline')));
    } catch (e) {
      if (e instanceof StoreError) {
        req.log.warn({ filter: f }, 'discover: database unavailable');
        return fail(reply, 503, 'unavailable', 'database unavailable');
      }
      const code = e instanceof CgError ? e.code : 'unknown';
      req.log.warn({ code, filter: f }, 'discover: source unavailable');
      if (code === 'config') return fail(reply, 503, 'upstream_not_configured', 'market data source not configured');
      return fail(reply, code === 'budget' ? 503 : 502, 'upstream_unavailable', 'market data unavailable');
    }
  });
}
