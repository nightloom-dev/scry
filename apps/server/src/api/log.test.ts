import { DrizzleQueryError } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import { routes } from '@scry/shared';
import { buildApp } from './app.js';
import { hourlyHit } from './rate-limit.js';

// Syntactically valid base58 of address length, obviously fake: one repeated character, not a real key.
const FAKE = 'A'.repeat(43);
const FAKE_GUARD = 'B'.repeat(43);

// The app is built the way main.ts builds it (logger on, same serializers); only the stream and the throwaway test routes are ours.
async function logOf(method: 'GET' | 'POST', url: string, extra?: (app: FastifyInstance) => void): Promise<{ lines: string[]; status: number; body: string }> {
  const lines: string[] = [];
  const app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1 }, { logger: { level: 'trace', stream: { write: (m: string) => { lines.push(m); } } } });
  extra?.(app);
  const res = await app.inject({ method, url });
  await app.close();
  return { lines, status: res.statusCode, body: res.body };
}
const noWallet = (lines: string[]) => { const all = lines.join(''); expect(all).not.toContain(FAKE); expect(all).not.toContain(FAKE_GUARD); expect(all).not.toContain('wallet='); return all; };

describe('request log carries no query string', () => {
  it.each([
    ['a route that answers 401 (deep X-Ray)', '/v1/xray/token/ScryFakeMint111111111111111111111111111111?wallet=', 401],
    ['a rwa route', '/v1/xray/rwa/gold?wallet=', 401],
    ['a route that answers 500', '/boom?wallet=', 500],
  ] as const)('%s: path logged, address not', async (_n, base, status) => {
    const path = base.split('?')[0]!;
    const { lines, status: got } = await logOf('GET', `${base}${FAKE}`, (a) => { a.get('/boom', async () => { throw new Error('db exploded'); }); });
    expect(got).toBe(status);
    expect(noWallet(lines)).toContain(path);
  });

  it('a handler that reads ?wallet= runs and answers 200; the log has the path and no address', async () => {
    const { lines, status, body } = await logOf('GET', `/echo?wallet=${FAKE}`, (a) => { a.get('/echo', async (req) => ({ got: (req.query as { wallet: string }).wallet })); });
    expect(status).toBe(200);
    expect(body).toContain(FAKE);
    expect(noWallet(lines)).toContain('/echo');
  });
});

describe('request log: routes with a wallet in the path', () => {
  // the guard routes need trade deps: throwaway handlers on the real patterns from the route table
  const mount = (a: FastifyInstance) => {
    a.post(routes.guardUpdatePrepare.path, async () => ({ ok: true }));
    a.post(routes.guardCancelPrepare.path, async () => ({ ok: true }));
  };
  it.each([
    ['GET', `/v1/xray/wallet/${FAKE}`, '/v1/xray/wallet/:address'],
    ['POST', `/v1/guards/${FAKE_GUARD}/update/prepare`, '/v1/guards/:id/update/prepare'],
    ['POST', `/v1/guards/${FAKE_GUARD}/cancel/prepare?wallet=${FAKE}`, '/v1/guards/:id/cancel/prepare'],
  ] as const)('%s %s logs the pattern', async (method, url, pattern) => {
    const { lines, status } = await logOf(method, url, mount);
    expect(status).toBe(url.includes('xray') ? 401 : 200);
    expect(noWallet(lines)).toContain(pattern);
  });

  it('a request that matched no route logs a placeholder, not the path', async () => {
    const { lines, status } = await logOf('GET', `/v1/xray/wallet/${FAKE}/extra?wallet=${FAKE}`);
    expect(status).toBe(404);
    expect(noWallet(lines)).toContain('(no route)');
  });
});

describe('error log carries no query parameters', () => {
  it('a DrizzleQueryError (params, sql, cause) logs type and a fixed message, with the SQLSTATE code', async () => {
    const cause = Object.assign(new Error(`duplicate key value (wallet)=(${FAKE}) already exists`), { name: 'PostgresError', code: '23505', detail: `Key (wallet)=(${FAKE}) already exists.` });
    const { lines, status } = await logOf('GET', '/db', (a) => { a.get('/db', async () => { throw new DrizzleQueryError('select * from users where wallet = $1', [FAKE], cause); }); });
    expect(status).toBe(500);
    const all = noWallet(lines);
    expect(all).not.toContain('select * from users');
    expect(all).toContain('unhandled error');
    expect(all).toContain('DrizzleQueryError');
    expect(all).toContain('23505');
  });

  it('a bare driver error without params is withheld too (its message quotes values)', async () => {
    const e = Object.assign(new Error(`value ${FAKE} too long`), { name: 'PostgresError', code: '22001' });
    const { lines } = await logOf('GET', '/pg', (a) => { a.get('/pg', async () => { throw e; }); });
    noWallet(lines);
  });

  it('a plain Error still logs its message and stack', async () => {
    const { lines } = await logOf('GET', '/boom', (a) => { a.get('/boom', async () => { throw new Error('boom happened'); }); });
    const all = lines.join('');
    expect(all).toContain('boom happened');
    expect(all).toContain('log.test.ts');
  });
});

describe('hourlyHit failures', () => {
  const failing = (e: Error): Redis => ({ multi: () => ({ incr: () => ({ expire: () => ({ exec: async () => { throw e; } }) }) }) }) as unknown as Redis;
  const redisErr = (msg: string) => Object.assign(new Error(msg), { name: 'ReplyError', code: 'EXECABORT', command: { name: 'incr', args: [`scry:rl:tip:${FAKE}`] } });

  it('rethrows a plain Error with the name and code only', async () => {
    const e = await hourlyHit(failing(redisErr(`READONLY ${FAKE}`)), `scry:rl:tip:${FAKE}`).catch((x: unknown) => x as Error) as Error;
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toBe('rate limiter: redis failed (ReplyError EXECABORT)');
    expect(Object.keys(e)).toEqual([]);
    expect(e.cause).toBeUndefined();
  });

  it('a caller still fails closed (500) and the log has no key', async () => {
    const { lines, status } = await logOf('GET', '/rl', (a) => { a.get('/rl', async () => hourlyHit(failing(redisErr('READONLY')), `scry:rl:tip:${FAKE}`)); });
    expect(status).toBe(500);
    expect(noWallet(lines)).toContain('rate limiter: redis failed');
  });
});

describe('reply sent twice', () => {
  it('the warning carries no query string and no concrete path', async () => {
    const { lines } = await logOf('GET', `/twice?wallet=${FAKE}`, (a) => { a.get('/twice', async (_req, reply) => { void reply.send('a'); void reply.send('b'); return reply; }); });
    expect(noWallet(lines)).toContain('already sent');
  });
});
