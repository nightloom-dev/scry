import { generateKeyPairSync } from 'node:crypto';
import { ApiError } from '@scry/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../api/app.js';
import type { AuthDeps } from '../auth/index.js';
import { heliusUpstream, type RpcUpstream } from './routes.js';

const SECRET = 'sk-test-secret-key';
const ok = { jsonrpc: '2.0', id: 1, result: { value: 5 } };
const GOOD = 'known-install-token';
// only the install lookup is real here; the rest of AuthDeps is unused by the RPC route
const auth = { installExists: async (t: string) => t === GOOD, jwtKey: generateKeyPairSync('ed25519').privateKey } as unknown as AuthDeps;
const mk = (up?: RpcUpstream) =>
  buildApp({ pingDb: async () => 1, pingRedis: async () => 1, rpcUpstream: up, auth });
const call = (app: ReturnType<typeof mk>, cluster: string, payload: unknown, token: string | null = GOOD) =>
  app.inject({
    method: 'POST', url: `/v1/rpc/${cluster}`, payload: payload as object, headers: token ? { 'x-install-token': token } : {},
  });
const code = (res: { json(): unknown }) => ApiError.parse(res.json()).error.code;
const req = (method: string) => ({ jsonrpc: '2.0', id: 1, method, params: [] });

describe('POST /v1/rpc/:cluster', () => {
  it('proxies an allowed method and returns the upstream response (AC-20)', async () => {
    const up = vi.fn<RpcUpstream>(async () => ({ status: 200, body: JSON.stringify(ok) }));
    const res = await call(mk(up), 'devnet', req('getBalance'));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(ok);
    expect(up).toHaveBeenCalledWith('devnet', JSON.stringify(req('getBalance')));
  });

  it('rejects a method outside the allowlist with 4xx {error}', async () => {
    const up = vi.fn<RpcUpstream>();
    const res = await call(mk(up), 'mainnet', req('sendTransaction'));
    expect(res.statusCode).toBe(403);
    expect(code(res)).toBe('method_not_allowed');
    expect(up).not.toHaveBeenCalled();
  });

  it('rejects batches, unknown cluster, malformed and oversized bodies', async () => {
    const up = vi.fn<RpcUpstream>();
    const app = mk(up);
    const batch = await call(app, 'mainnet', [req('getBalance')]);
    expect([batch.statusCode, code(batch)]).toEqual([400, 'batch_not_allowed']);
    const cl = await call(app, 'testnet', req('getBalance'));
    expect([cl.statusCode, code(cl)]).toEqual([404, 'unknown_cluster']);
    const bad = await call(app, 'mainnet', { method: 'getBalance' });
    expect([bad.statusCode, code(bad)]).toEqual([400, 'invalid_request']);
    const big = await call(app, 'mainnet', { ...req('getBalance'), params: ['x'.repeat(70_000)] });
    expect(big.statusCode).toBe(413);
    expect(code(big)).toBeTruthy();
    expect(up).not.toHaveBeenCalled();
  });

  it('passes an upstream JSON-RPC error through as sent', async () => {
    const err = { jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Invalid params' } };
    const res = await call(mk(async () => ({ status: 200, body: JSON.stringify(err) })), 'mainnet', req('getBalance'));
    expect(res.json()).toEqual(err);
  });

  it('hides upstream failures (and the key) behind 502', async () => {
    const res = await call(mk(async () => { throw new Error(`fetch failed https://x/?api-key=${SECRET}`); }), 'mainnet', req('getBalance'));
    expect([res.statusCode, code(res)]).toEqual([502, 'rpc_upstream']);
    expect(res.body).not.toContain(SECRET);
  });

  it('503 when no upstream is configured; heliusUpstream needs a key', async () => {
    const r = await call(mk(), 'mainnet', req('getBalance'));
    expect([r.statusCode, code(r)]).toEqual([503, 'rpc_unavailable']);
    expect(heliusUpstream({ HELIUS_API_KEY: undefined, HELIUS_MAINNET_URL: 'a', HELIUS_DEVNET_URL: 'b' })).toBeUndefined();
  });

  it('maps a non-2xx upstream status to 502', async () => {
    const res = await call(mk(async () => ({ status: 429, body: '{"x":1}' })), 'mainnet', req('getBalance'));
    expect([res.statusCode, code(res)]).toEqual([502, 'rpc_upstream']);
    expect(res.body).not.toContain('"x"');
  });

  it('401 {error} without a valid install token, nothing reaches upstream', async () => {
    const up = vi.fn<RpcUpstream>(async () => ({ status: 200, body: JSON.stringify(ok) }));
    const app = mk(up);
    for (const t of [null, 'unknown-token']) {
      const res = await call(app, 'mainnet', req('getBalance'), t);
      expect([res.statusCode, code(res)]).toEqual([401, 'unauthorized']);
    }
    expect(up).not.toHaveBeenCalled();
    expect((await call(app, 'mainnet', req('getBalance'))).statusCode).toBe(200);
  });

  it('refuses everything when the app is built without auth deps', async () => {
    const app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, rpcUpstream: async () => ({ status: 200, body: '{}' }) });
    const res = await call(app, 'mainnet', req('getBalance'));
    expect([res.statusCode, code(res)]).toEqual([401, 'unauthorized']);
  });
});

describe('heliusUpstream', () => {
  const cfg = { HELIUS_API_KEY: SECRET, HELIUS_MAINNET_URL: 'https://m.test', HELIUS_DEVNET_URL: 'https://d.test' };
  const stub = (res: Response) => { const f = vi.fn(async () => res); vi.stubGlobal('fetch', f); return f; };
  afterEach(() => vi.unstubAllGlobals());

  it('appends the key, picks the host by cluster, keeps the key out of the result', async () => {
    const f = stub(new Response(JSON.stringify(ok), { status: 200 }));
    const out = await heliusUpstream(cfg)!('devnet', '{"a":1}');
    expect(f).toHaveBeenCalledWith(`https://d.test/?api-key=${SECRET}`, expect.objectContaining({ body: '{"a":1}' }));
    expect(out).toEqual({ status: 200, body: JSON.stringify(ok) });
    expect(JSON.stringify(out)).not.toContain(SECRET);
    await heliusUpstream(cfg)!('mainnet', '{}');
    expect((f.mock.calls[1] as unknown as string[])[0]).toMatch(/^https:\/\/m\.test/);
  });

  it('rejects a response over 8 MiB', async () => {
    stub(new Response('x'.repeat(8 * 1024 * 1024 + 1), { status: 200 }));
    await expect(heliusUpstream(cfg)!('mainnet', '{}')).rejects.toMatchObject({ name: 'ResponseTooLarge' });
  });
});
