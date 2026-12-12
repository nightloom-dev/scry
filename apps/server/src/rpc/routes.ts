import { Cluster, RPC_METHODS, RPC_PATH, type ApiError } from '@scry/shared';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.js';

export type RpcUpstream = (cluster: Cluster, payload: string) => Promise<{ status: number; body: string }>;

const MAX_BODY = 64 * 1024;
const MAX_RESPONSE = 8 * 1024 * 1024; // enough for getMultipleAccounts
const Req = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.enum(RPC_METHODS),
  params: z.array(z.unknown()).optional(),
});

const fail = (code: string, message: string): ApiError => ({ error: { code, message } });

/** Helius URL with the key: the one place that builds it. Never log or return it. */
export function heliusUrl(cfg: Pick<Config, 'HELIUS_API_KEY' | 'HELIUS_MAINNET_URL' | 'HELIUS_DEVNET_URL'>, cluster: Cluster): string | undefined {
  if (!cfg.HELIUS_API_KEY) return undefined;
  const base = cluster === 'mainnet' ? cfg.HELIUS_MAINNET_URL : cfg.HELIUS_DEVNET_URL;
  return `${base}/?api-key=${encodeURIComponent(cfg.HELIUS_API_KEY)}`;
}

/** Real upstream: Helius. The key is appended here and never leaves this closure. */
export function heliusUpstream(cfg: Pick<Config, 'HELIUS_API_KEY' | 'HELIUS_MAINNET_URL' | 'HELIUS_DEVNET_URL'>): RpcUpstream | undefined {
  if (!cfg.HELIUS_API_KEY) return undefined;
  return async (cluster, payload) => {
    const res = await fetch(heliusUrl(cfg, cluster)!, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: payload, signal: AbortSignal.timeout(10_000),
    });
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const c of res.body ?? []) {
      size += c.length;
      if (size > MAX_RESPONSE) { throw Object.assign(new Error('too large'), { name: 'ResponseTooLarge' }); }
      chunks.push(c);
    }
    return { status: res.status, body: Buffer.concat(chunks).toString('utf8') };
  };
}

/**
 * POST /v1/rpc/:cluster. Single JSON-RPC calls only, method allowlist from @scry/shared.
 * `auth` is the hook point for the install-token check (route auth is `install`, task scry-2ez.10).
 */
export async function rpcRoutes(app: FastifyInstance, opts: { upstream?: RpcUpstream; auth: preHandlerAsyncHookHandler }) {
  app.post<{ Params: { cluster: string } }>(
    RPC_PATH,
    { bodyLimit: MAX_BODY, preHandler: opts.auth },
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
        if (up.status < 200 || up.status > 299) {
          req.log.warn({ upstreamStatus: up.status }, 'rpc upstream non-2xx');
          return reply.code(502).send(fail('rpc_upstream', 'rpc upstream failed'));
        }
        return reply.code(up.status).type('application/json').send(up.body);
      } catch (err) {
        // log only name/cause code: err.message may contain the upstream URL with the key
        const e = err as { name?: string; cause?: { code?: string } };
        req.log.warn({ errName: e.name, causeCode: e.cause?.code }, 'rpc upstream error');
        return reply.code(502).send(fail('rpc_upstream', 'rpc upstream failed'));
      }
    },
  );
}
