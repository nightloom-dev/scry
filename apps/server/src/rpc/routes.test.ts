import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../api/app.js';
import { heliusUpstream, type RpcUpstream } from './routes.js';

const SECRET = 'sk-test-secret-key';
const ok = { jsonrpc: '2.0', id: 1, result: { value: 5 } };
const mk = (up?: RpcUpstream) =>
  buildApp({ pingDb: async () => 1, pingRedis: async () => 1, rpcUpstream: up });
const call = (app: ReturnType<typeof mk>, cluster: string, payload: unknown) =>
  app.inject({ method: 'POST', url: `/v1/rpc/${cluster}`, payload: payload as object });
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
    expect(res.json().error.code).toBe('method_not_allowed');
    expect(up).not.toHaveBeenCalled();
  });

  it('rejects batches, unknown cluster, malformed and oversized bodies', async () => {
    const up = vi.fn<RpcUpstream>();
    const app = mk(up);
    expect((await call(app, 'mainnet', [req('getBalance')])).statusCode).toBe(400);
    expect((await call(app, 'testnet', req('getBalance'))).statusCode).toBe(404);
    expect((await call(app, 'mainnet', { method: 'getBalance' })).statusCode).toBe(400);
    const big = await call(app, 'mainnet', { ...req('getBalance'), params: ['x'.repeat(70_000)] });
    expect(big.statusCode).toBe(413);
    expect(big.json().error).toBeDefined();
    expect(up).not.toHaveBeenCalled();
  });

  it('passes an upstream JSON-RPC error through as sent', async () => {
    const err = { jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Invalid params' } };
    const res = await call(mk(async () => ({ status: 200, body: JSON.stringify(err) })), 'mainnet', req('getBalance'));
    expect(res.json()).toEqual(err);
  });

  it('hides upstream failures (and the key) behind 502', async () => {
    const res = await call(mk(async () => { throw new Error(`fetch failed https://x/?api-key=${SECRET}`); }), 'mainnet', req('getBalance'));
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain(SECRET);
  });

  it('503 when no upstream is configured; heliusUpstream needs a key', async () => {
    expect((await call(mk(), 'mainnet', req('getBalance'))).statusCode).toBe(503);
    expect(heliusUpstream({ HELIUS_MAINNET_URL: 'a', HELIUS_DEVNET_URL: 'b' })).toBeUndefined();
  });
});
