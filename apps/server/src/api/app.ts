import { routes } from '@scry/shared';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
  type preHandlerAsyncHookHandler,
} from 'fastify';
import { createAuth, type AuthDeps } from '../auth/index.js';
import { drillRoutes, type DrillRouteDeps } from '../drill/routes.js';
import { createDrillChart } from '../drill/view.js';
import { liveRoutes, type LiveOptions } from '../live/live.js';
import { incidentRoutes } from '../incidents/routes.js';
import type { CgCache, CgClient } from '../cg/client.js';
import { discoverRoutes } from '../discover/routes.js';
import type { DiscoverStore } from '../discover/store.js';
import type { MintAccount } from '../xray/deep.js';
import {
  DEEP_CAPS,
  installLimited,
  RESOLVE_CAPS,
  RESOLVE_QUICK_CAPS,
  ROUTE_CAPS,
  XRAY_CAPS,
  type Caps,
} from '../xray/limit.js';
import { xrayMoreRoutes } from '../xray/routes.js';
import type { DexIds } from '../xray/rules.config.js';
import type { RwaStore } from '../xray/rwa.store.js';
import { radarRoutes } from '../radar/radar.js';
import { resolveRoutes, type ResolveOpts } from '../resolve/resolve.js';
import { xrayRoutes } from '../xray/token.js';
import type { RadarReader } from '../xray/crowd.js';
import { radarFromDb } from '../xray/crowd.db.js';
import { createViewRecorder, type ViewRecorder } from '../xray/views.js';
import { receiptRoutes, type ReceiptConfig } from '../receipts/receipts.js';
import { skrRoutes, type SkrConfig } from '../skr/skr.js';
import { tradeRoutes, type TradeDeps } from '../trade/routes.js';
import { rpcRoutes, type RpcUpstream } from '../rpc/routes.js';
import { fail, installErrorHandlers, within } from './errors.js';
import { logErr, logHooks, logRequest } from './log.js';

/** Dependencies are probes so the app can be built (and unit-tested) without live services. */
export type Deps = {
  pingDb: () => Promise<unknown>;
  pingRedis: () => Promise<unknown>;
  rpcUpstream?: RpcUpstream;
  auth?: AuthDeps;
  cg?: CgClient;
  discover?: { cache?: CgCache; store?: DiscoverStore; now?: () => number; deadlineMs?: number };
  resolve?: Pick<ResolveOpts, 'rpc' | 'rpcTimeoutMs' | 'quickDeadlineMs' | 'db'>;
  xray?: {
    dexIds?: DexIds;
    budgetMs?: number;
    deepBudgetMs?: number;
    rwa?: RwaStore;
    mintAccount?: MintAccount;
    now?: () => number;
    /** Test seam: replaces the database radar reader. */
    radar?: RadarReader;
    /** Test seam: receives the view recorder (tests await `idle()` so no write outlives a test). */
    onViews?: (v: ViewRecorder) => void;
  };
  trade?: TradeDeps;
  /** Interval and limit overrides of the WebSocket endpoints (tests). They need `auth`. */
  live?: Partial<LiveOptions>;
  /** SKR mint and cluster (SPEC 9.5). The routes need `auth` and `trade` (database, RPC) as well. */
  skr?: SkrConfig;
  /** Rug Drill routes (SPEC 8.2); need `auth`. */
  drill?: Omit<DrillRouteDeps, 'db' | 'redis' | 'auth'>;
  /**
   * Receipt signing key (absent = POST /v1/receipts answers 503) and the public base URL of the receipt links.
   * Needs `auth` and `trade`.
   */
  receipts?: ReceiptConfig;
};

const denyAll: preHandlerAsyncHookHandler = async (_req, reply) => {
  return fail(reply, 401, 'unauthorized', 'authentication unavailable');
};

export function buildApp(
  deps: Deps,
  opts: {
    logger?: boolean | { level: string; stream: { write(msg: string): void } };
    trustProxy?: boolean | number | string;
  } = {},
): FastifyInstance {
  const logger = opts.logger
    ? { ...(opts.logger === true ? {} : opts.logger), serializers: { req: logRequest, err: logErr }, hooks: logHooks }
    : false;
  const app = Fastify({ logger, trustProxy: opts.trustProxy ?? false } as FastifyServerOptions);
  installErrorHandlers(app);
  const auth = deps.auth && createAuth(deps.auth);
  if (auth) void app.register(auth.plugin);
  // per-install limits (xray/limit.ts)
  const lim = (name: string, caps: Caps, g: preHandlerAsyncHookHandler) => installLimited(deps.auth, name, caps, g);
  // no auth deps = no way to check install tokens: the route refuses everything rather than being open
  void app.register(rpcRoutes, {
    upstream: deps.rpcUpstream,
    auth: lim('rpc', ROUTE_CAPS.rpc, auth ? auth.installAuth : denyAll),
  });
  if (auth && deps.auth) {
    void app.register(incidentRoutes, {
      db: deps.auth.db,
      devicesAuth: lim('devices', ROUTE_CAPS.devices, auth.installAuth),
      ackAuth: lim('ack', ROUTE_CAPS.ack, auth.installAuth),
      jwt: auth.jwtAuth,
      cg: deps.cg,
      now: deps.xray?.now,
      drillChart: deps.drill && createDrillChart(deps.auth.db, deps.drill.packs),
    });
  }
  if (auth && deps.auth) {
    void app.register(liveRoutes, { auth, db: deps.auth.db, redis: deps.auth.redis, cg: deps.cg, options: deps.live });
  }
  // the X-Ray routes only require an install token; a valid session JWT, when sent, names the wallet
  // (a failure is not an error)
  const sessionWallet = auth && (async (req: FastifyRequest) => {
    const refuse = { code: () => refuse, send: () => refuse, sent: false }; // swallows jwtAuth's 401
    await auth.jwtAuth(req, refuse as unknown as FastifyReply);
    return req.wallet ?? null;
  });
  // Crowd Radar and view recording need the database: without auth deps the X-Ray answers carry `radar: null`
  // and record nothing
  const crowd = auth && deps.auth?.db ? {
    db: deps.auth.db,
    radar: deps.xray?.radar ?? radarFromDb(deps.auth.db),
    views: createViewRecorder({ db: deps.auth.db, wallet: sessionWallet! }),
    wallet: sessionWallet,
  } : { wallet: sessionWallet };
  if ('views' in crowd && crowd.views) deps.xray?.onViews?.(crowd.views);
  const xrayLim = (g: preHandlerAsyncHookHandler) => lim('xray', XRAY_CAPS, g);
  void app.register(xrayRoutes, {
    ...crowd,
    cg: deps.cg,
    dexIds: deps.xray?.dexIds,
    budgetMs: deps.xray?.budgetMs,
    rwa: deps.xray?.rwa,
    auth: xrayLim(auth ? auth.guard[routes.xrayToken.auth] : denyAll),
  });
  void app.register(xrayMoreRoutes, {
    cg: deps.cg,
    ...deps.xray,
    ...crowd,
    guard: (k) => xrayLim(auth ? auth.guard[k] : denyAll),
    deepLimit: (g) => lim('xray-deep', DEEP_CAPS, g),
  });
  void app.register(discoverRoutes, {
    cg: deps.cg,
    ...deps.discover,
    dexIds: deps.xray?.dexIds,
    auth: lim('discover', ROUTE_CAPS.discover, auth ? auth.guard[routes.discover.auth] : denyAll),
  });
  void app.register(radarRoutes, {
    installAuth: lim('radar-token', ROUTE_CAPS.radarToken, auth ? auth.guard[routes.radarToken.auth] : denyAll),
    voteAuth: auth ? auth.guard[routes.radarVote.auth] : denyAll,
    resolveSgt: auth ? auth.resolveSgt : async () => ({ ok: false }),
    cg: deps.cg,
    deps: deps.auth && { db: deps.auth.db, redis: deps.auth.redis, prefix: deps.auth.prefix },
  });
  // like the other jwt routes: without auth deps nothing is served (denyAll)
  if (deps.trade) {
    void app.register(tradeRoutes, {
      skr: deps.skr,
      receiptCluster: deps.receipts?.cluster,
      ...deps.trade,
      limit: deps.auth,
      auth: auth ? auth.guard[routes.tradeQuote.auth] : denyAll,
    });
  }
  if (auth && deps.auth && deps.trade) {
    void app.register(skrRoutes, {
      jwtAuth: auth.guard[routes.skrStatus.auth],
      resolveSgt: auth.resolveSgt,
      db: deps.auth.db,
      redis: deps.auth.redis,
      keyPrefix: deps.auth.prefix,
      rpc: deps.trade.rpc,
      cfg: deps.skr,
      budgetMs: deps.trade.rpcBudgetMs,
    });
  }
  if (auth && deps.auth && deps.drill) {
    void app.register(drillRoutes, {
      ...deps.drill,
      db: deps.auth.db,
      redis: deps.auth.redis,
      auth: auth.guard[routes.drill.auth],
    });
  }
  if (auth && deps.auth && deps.trade) {
    void app.register(receiptRoutes, {
      jwtAuth: auth.guard[routes.receipt.auth],
      db: deps.auth.db,
      rpc: deps.trade.rpc,
      cfg: deps.receipts ?? { baseUrl: 'http://localhost', cluster: 'mainnet' },
      budgetMs: deps.trade.rpcBudgetMs,
    });
  }
  void app.register(resolveRoutes, {
    cg: deps.cg,
    ...deps.resolve,
    dexIds: deps.xray?.dexIds,
    rwa: deps.xray?.rwa,
    budgetMs: deps.xray?.budgetMs,
    auth: lim('resolve', RESOLVE_CAPS, auth ? auth.guard[routes.resolve.auth] : denyAll),
    quickAuth: lim('resolve-quick', RESOLVE_QUICK_CAPS, auth ? auth.guard[routes.resolveQuick.auth] : denyAll),
  });
  const counts = new Map<string, number>();

  app.addHook('onResponse', async (req, reply) => {
    const key = `method="${req.method}",status="${reply.statusCode}"`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });

  app.get('/health', async (_req, reply) => {
    const [db, redis] = await Promise.allSettled([within(deps.pingDb(), 2000), within(deps.pingRedis(), 2000)]);
    const body = { db: db.status === 'fulfilled', redis: redis.status === 'fulfilled' };
    return reply.code(body.db && body.redis ? 200 : 503).send(body);
  });

  // Limit: hand-written Prometheus text (one gauge, one counter); histograms would need prom-client (a new dependency).
  app.get('/metrics', async (_req, reply) => {
    const lines = [
      '# HELP scry_up Process is up.', '# TYPE scry_up gauge', 'scry_up 1',
      '# HELP scry_http_requests_total HTTP responses by method and status.', '# TYPE scry_http_requests_total counter',
      ...[...counts].map(([k, v]) => `scry_http_requests_total{${k}} ${v}`),
    ];
    return reply.type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
  });

  return app;
}
