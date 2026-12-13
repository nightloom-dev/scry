import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

const FAKE = 'ScryFakeWallet1111111111111111111111111111';

// The app is built the way main.ts builds it (logger on, same serializers); only the stream is ours.
async function logOf(method: 'GET' | 'POST', url: string, boom = false): Promise<{ lines: string[]; status: number }> {
  const lines: string[] = [];
  const app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1 }, { logger: { level: 'trace', stream: { write: (m: string) => { lines.push(m); } } } });
  if (boom) app.get('/boom', async () => { throw new Error('db exploded'); });
  const res = await app.inject({ method, url });
  await app.close();
  return { lines, status: res.statusCode };
}

describe('request log carries no query string', () => {
  it.each([
    ['a route that answers 401 (deep X-Ray)', '/v1/xray/token/ScryFakeMint111111111111111111111111111111?wallet=', 401],
    ['a rwa route', '/v1/xray/rwa/gold?wallet=', 401],
    ['a route that answers 404', '/nope?wallet=', 404],
    ['a route that answers 500', '/boom?wallet=', 500],
  ] as const)('%s: path logged, address not', async (_n, base, status) => {
    const path = base.split('?')[0]!;
    const { lines, status: got } = await logOf('GET', `${base}${FAKE}`, path === '/boom');
    expect(got).toBe(status);
    const all = lines.join('');
    expect(all).toContain(path);
    expect(all).not.toContain(FAKE);
    expect(all).not.toContain('wallet=');
  });
});
