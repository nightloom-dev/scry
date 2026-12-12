import { Cluster, RPC_METHODS, RPC_PATH, type ApiError } from '@scry/shared';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';

export type RpcUpstream = (cluster: Cluster, payload: string) => Promise<{ status: number; body: string }>;

const MAX_BODY = 64 * 1024;
const Req = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.enum(RPC_METHODS),
  params: z.array(z.unknown()).optional(),
});

const fail = (code: string, message: string): ApiError => ({ error: { code, message } });

/** Real upstream: Helius. The key is appended here and never leaves this closure. */
export function heliusUpstream(cfg: Pick<Config, 'HELIUS_API_KEY' | 'HELIUS_MAINNET_URL' | 'HELIUS_DEVNET_URL'>): RpcUpstream | undefined {
  const key = cfg.HELIUS_API_KEY;
  if (!key) return undefined;
  return async (cluster, payload) => {
    const base = cluster === 'mainnet' ? cfg.HELIUS_MAINNET_URL : cfg.HELIUS_DEVNET_URL;
    const res = await fetch(`${base}/?api-key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: payload, signal: AbortSignal.timeout(10_000),
    });
    return { status: res.status, body: await res.text() };
  };
}

/**
 * POST /v1/rpc/:cluster. Single JSON-RPC calls only, method allowlist from @scry/shared.
 * `auth` is the hook point for the install-token check (route auth is `install`, task scry-2ez.10).
 */
export async function rpcRoutes(app: FastifyInstance, opts: { upstream?: RpcUpstream; auth?: preHandlerAsyncHookHandler }) {
  app.post<{ Params: { cluster: string } }>(
    RPC_PATH,
    // TODO(scry-2ez.10): pass the install-token middleware as `opts.auth`; until then the route is open.
    { bodyLimit: MAX_BODY, ...(opts.auth && { preHandler: opts.auth }) },
    async (req, reply) => {
      const cluster = Cluster.safeParse(req.params.cluster);
      if (!cluster.success) return reply.code(404).send(fail('unknown_cluster', 'unknown cluster'));
      if (Array.isArray(req.body)) return reply.code(400).send(fail('batch_not_allowed', 'batch requests are not allowed'));
      const body = Req.safeParse(req.body);
      if (!body.success) {
        const m = (req.body as { method?: unknown } | null)?.method;
        const denied = m !== undefined && !RPC_METHODS.includes(m as never);
        return reply.code(denied ? 403 : 400)
          .send(fail(denied ? 'method_not_allowed' : 'invalid_request', denied ? 'method not allowed' : 'malformed JSON-RPC request'));
      }
      if (!opts.upstream) return reply.code(503).send(fail('rpc_unavailable', 'rpc upstream not configured'));
      try {
        const up = await opts.upstream(cluster.data, JSON.stringify(body.data));
        return reply.code(up.status).type('application/json').send(up.body);
      } catch {
        // never echo the error: its message may contain the upstream URL with the key
        return reply.code(502).send(fail('rpc_upstream', 'rpc upstream failed'));
      }
    },
  );
}
