import Fastify, { type FastifyInstance } from 'fastify';
import { rpcRoutes, type RpcUpstream } from '../rpc/routes.js';
import { installErrorHandlers } from './errors.js';

/** Dependencies are probes so the app can be built (and unit-tested) without live services. */
export type Deps = { pingDb: () => Promise<unknown>; pingRedis: () => Promise<unknown>; rpcUpstream?: RpcUpstream };

const within = <T>(p: Promise<T>) => // probes must not hang /health
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 2000).unref())]);

// ponytail: hand-written Prometheus text; switch to prom-client (needs an ADR) when we need histograms
export function buildApp(deps: Deps, opts: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false });
  installErrorHandlers(app);
  void app.register(rpcRoutes, {
    upstream: deps.rpcUpstream,
    // TODO(scry-2ez.10): replace this no-op with the install-token preHandler; until then the route is open.
    auth: async () => {},
  });
  const counts = new Map<string, number>();

  app.addHook('onResponse', async (req, reply) => {
    const key = `method="${req.method}",status="${reply.statusCode}"`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });

  app.get('/health', async (_req, reply) => {
    const [db, redis] = await Promise.allSettled([within(deps.pingDb()), within(deps.pingRedis())]);
    const body = { db: db.status === 'fulfilled', redis: redis.status === 'fulfilled' };
    return reply.code(body.db && body.redis ? 200 : 503).send(body);
  });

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
