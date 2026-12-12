import { describe, expect, it } from 'vitest';
import { CG_CACHE_KEEP_SEC } from './ttl.js';
import { CgClient, CreditGovernor, type CgCache, type CgFetch } from './client.js';

const T0 = Date.parse('2026-12-12T10:00:00Z');
function mk(cache: CgCache, now = () => T0) {
  let calls = 0;
  const fetch: CgFetch = async () => { calls++; return { status: 200, headers: { get: () => null }, json: async () => ({ ok: calls }) }; };
  const cg = new CgClient({ apiKey: 'k', cache, governor: new CreditGovernor(1000), fetch, sleep: async () => {}, now });
  return { cg, calls: () => calls };
}
const entry = (t: unknown) => JSON.stringify({ d: { old: true }, t });
const withEntry = (v: string): CgCache => ({ get: async () => v, set: async () => {} });

describe('CgClient cache reads', () => {
  it('a cache whose get rejects is a miss: the request goes to the network and answers', async () => {
    const { cg, calls } = mk({ get: async () => { throw new Error('redis down'); }, set: async () => { throw new Error('redis down'); } });
    expect((await cg.get('/x', {}, { ttlSec: 60, priority: 1 })).data).toEqual({ ok: 1 });
    expect(calls()).toBe(1);
  });

  it('a cache whose get never resolves is a miss after the read timeout', async () => {
    const { cg, calls } = mk({ get: () => new Promise(() => {}), set: () => new Promise(() => {}) });
    expect((await cg.get('/x', {}, { ttlSec: 60, priority: 1 })).data).toEqual({ ok: 1 });
    expect(calls()).toBe(1);
  });

  it('an entry older than the caller TTL is a miss; a fresh one is a hit', async () => {
    const old = new Date(T0 - 900_000).toISOString(); // written by a 15 minute caller
    const stale = mk(withEntry(entry(old)));
    expect((await stale.cg.get('/x', {}, { ttlSec: 15, priority: 1 })).data).toEqual({ ok: 1 });
    const hit = mk(withEntry(entry(old)));
    expect((await hit.cg.get('/x', {}, { ttlSec: 900, priority: 1 })).data).toEqual({ old: true });
    expect(hit.calls()).toBe(0);
  });

  it.each([[undefined], ['not a date'], [12345]])('an entry with timestamp %s is a miss, not a RangeError later', async (t) => {
    const { cg, calls } = mk(withEntry(entry(t)));
    const r = await cg.get('/x', {}, { ttlSec: 60, priority: 1 });
    expect(r.data).toEqual({ ok: 1 });
    expect(Number.isFinite(Date.parse(r.fetchedAt))).toBe(true);
    expect(calls()).toBe(1);
  });
});

describe('CgClient cache writes', () => {
  it('a short write is kept for CG_CACHE_KEEP_SEC and a long one for its own TTL; freshness is decided by the reader: 15 s writer, 900 s reader hits, 15 s reader misses', async () => {
    let t = T0;
    const store = new Map<string, string>();
    const ttls: number[] = [];
    const cache: CgCache = { get: async (k) => store.get(k) ?? null, set: async (k, v, _m, ttlMs) => { ttls.push(ttlMs); store.set(k, v); } };
    const { cg, calls } = mk(cache, () => t);
    await cg.get('/x', {}, { ttlSec: 15, priority: 1 });
    await new Promise((r) => setTimeout(r, 5));
    expect(ttls).toEqual([CG_CACHE_KEEP_SEC * 1000]);
    expect(CG_CACHE_KEEP_SEC).toBe(900);
    t += 16_000;
    await cg.get('/x', {}, { ttlSec: 900, priority: 1 });
    expect(calls()).toBe(1); // long-TTL reader inside 900 s: hit
    await cg.get('/x', {}, { ttlSec: 15, priority: 1 });
    expect(calls()).toBe(2); // 15 s reader after 16 s: miss
    await new Promise((r) => setTimeout(r, 5));
    await cg.get('/long', {}, { ttlSec: 86_400, priority: 1 });
    await new Promise((r) => setTimeout(r, 5));
    expect(ttls.at(-1)).toBe(86_400_000);
  });
});
