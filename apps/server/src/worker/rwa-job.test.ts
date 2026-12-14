import { eq } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CgError } from '../cg/client.js';
import { rwaMints } from '../db/schema.js';
import { fakeRpc, idl } from '../keeper/testkit.js';
import { createTestDb } from '../testdb.js';
import { composeWorker } from './compose.js';
import { createRwaJob, RWA_CATCHUP_ASSET_CALLS, RWA_CATCHUP_INTERVAL_MS, RWA_HINT_MAX, RWA_MAX_ASSET_CALLS, RWA_REFRESH_MS, RWA_STATE_KEY } from './rwa-job.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
const M1 = 'ScrySynth1111111111111111111111111111111111';
const M2 = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const M3 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

// Live shape (S4): `rwas/list` is a bare array; `rwas/{id}` is a flat object with `tokens[].platforms` and `tokens[].issuer_details`.
const asset = (id: string, tokens: { symbol: string; platforms: Record<string, string>; issuer?: string }[]) => ({
  id, symbol: id, name: id, asset_type: 'stock',
  tokens: tokens.map((t, i) => ({ id: `${id}-${i}`, symbol: t.symbol, name: t.symbol, platforms: t.platforms, issuer_details: { id: t.issuer ?? 'issuer-a', name: 'Issuer A' } })),
});
type Source = { feed?: unknown; feedCalls?: number; list: unknown; assets: Record<string, unknown>; failList?: boolean; failAsset?: string; failStatus?: number; refuseAfter?: number; hold?: Record<string, Promise<void>>; entered?: Record<string, () => void> };
const source = (): Source => ({
  list: [{ id: 'aaa' }, { id: 'bbb' }, { id: 'ccc' }].map((x) => ({ ...x, symbol: x.id, name: x.id, asset_type: 'stock' })),
  assets: {
    aaa: asset('aaa', [{ symbol: 'aaax', platforms: { ethereum: '0xabc', solana: M1 } }]),
    bbb: asset('bbb', [{ symbol: 'bbbx', platforms: { ethereum: '0xdef' } }]), // no Solana token
    ccc: asset('ccc', [{ symbol: 'cccx', platforms: { solana: M2 }, issuer: 'issuer-b' }]),
  },
});
const memRedis = () => { const m = new Map<string, string>(); const fail = { get: false, set: false }; return { fail, get: async (k: string) => { if (fail.get) throw new Error('redis down'); return m.get(k) ?? null; }, set: (async (k: string, v: string) => { if (fail.set) throw new Error('redis down'); m.set(k, v); return 'OK'; }) as never, m }; };
const fakeTimer = () => { const sets: { fn: () => void; ms: number }[] = []; const cleared: unknown[] = []; return { sets, cleared, set: (fn: () => void, ms: number) => { sets.push({ fn, ms }); return sets.length; }, clear: (h: unknown) => { cleared.push(h); } }; };
const fakeCg = (s: Source) => {
  const paths: { path: string; priority: number; ttlSec: number }[] = [];
  return { paths, get: (async (path: string, _q: unknown, o: { priority: number; ttlSec: number }) => {
    if (path === '/onchain/pools/megafilter') { s.feedCalls = (s.feedCalls ?? 0) + 1; return { data: s.feed ?? {}, fetchedAt: '' }; } // the `stocks` feed document (shared cache key with the Discover feed)
    if (s.refuseAfter !== undefined && paths.length >= s.refuseAfter) throw new CgError('budget', 'refused');
    paths.push({ path, priority: o.priority, ttlSec: o.ttlSec });
    if (path === '/rwas/list') { if (s.failList) throw new CgError('http', 'boom', 500); return { data: s.list, fetchedAt: '' }; }
    const id = decodeURIComponent(path.replace('/rwas/', ''));
    s.entered?.[id]?.();
    if (s.hold?.[id]) await s.hold[id];
    if (id === s.failAsset) throw new CgError('http', 'boom', s.failStatus ?? 500);
    return { data: s.assets[id], fetchedAt: '' };
  }) as never };
};

describe.skipIf(!DB)('rwa allow-list job (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase;
  const logs: { info: object[]; warn: string[] } = { info: [], warn: [] };
  const log = { info: (o: object) => { logs.info.push(o); }, warn: (_o: object, m: string) => { logs.warn.push(m); } };
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); });
  afterAll(async () => { await tdb.drop(); });
  beforeEach(async () => { await db.delete(rwaMints); logs.info = []; logs.warn = []; });
  const rows = async () => (await db.select().from(rwaMints)).sort((a, b) => a.mint.localeCompare(b.mint));
  const mk = (s: Source, redis = memRedis(), extra: { maxAssetCalls?: number; now?: () => Date; timer?: ReturnType<typeof fakeTimer> } = {}) => { const cg = fakeCg(s); return { cg, redis, job: createRwaJob({ db, redis, cg, log, ...extra }) }; };

  it('fills the table from the list and the per-asset answers at the lowest priority with the RWA ttl; an asset without a Solana token adds no row', async () => {
    const { job, cg } = mk(source());
    await job.run();
    expect((await rows()).map((r) => [r.mint, r.rwaId, r.issuerId, r.symbol])).toEqual([[M2, 'ccc', 'issuer-b', 'CCCX'], [M1, 'aaa', 'issuer-a', 'AAAX']].sort((a, b) => a[0]!.localeCompare(b[0]!)));
    expect(cg.paths.map((p) => p.path)).toEqual(['/rwas/list', '/rwas/aaa', '/rwas/bbb', '/rwas/ccc']);
    expect(cg.paths.every((p) => p.priority === 3 && p.ttlSec === 600)).toBe(true);
    expect(logs.info).toEqual([{ assets: 3, upserted: 2, deleted: 0, skipped: 0, calls: 4, refused: 0 }]);
  });

  it('a mint that disappeared from the source is deleted after a full successful pass', async () => {
    const s = source(); const { job } = mk(s, memRedis(), { now: (() => { let t = Date.parse('2026-12-13T00:00:00Z'); return () => new Date((t += 1000)); })() });
    await job.run();
    s.assets.ccc = asset('ccc', [{ symbol: 'cccx', platforms: { solana: M3 } }]);
    await job.run();
    expect((await rows()).map((r) => r.mint).sort()).toEqual([M1, M3].sort());
  });

  it('a failing list, a failing asset and a refusing governor delete nothing and leave existing rows as they were', async () => {
    await db.insert(rwaMints).values({ mint: M3, rwaId: 'gone', issuerId: 'old', symbol: 'OLD', updatedAt: new Date('2020-01-01T00:00:00Z') });
    for (const patch of [{ failList: true }, { failAsset: 'ccc' }, { refuseAfter: 2 }] as Partial<Source>[]) {
      const s = { ...source(), ...patch };
      const { job } = mk(s);
      await job.run();
      const old = (await db.select().from(rwaMints).where(eq(rwaMints.mint, M3)))[0];
      expect(old).toMatchObject({ rwaId: 'gone', issuerId: 'old', symbol: 'OLD' });
      expect(old!.updatedAt.toISOString()).toBe('2020-01-01T00:00:00.000Z');
    }
    expect(logs.warn.filter((m) => !m.includes('first cycle incomplete'))).toHaveLength(3);
  });

  it('a failed pass resumes after the last asset read, and the stale row is deleted only once the cycle completes', async () => {
    await db.insert(rwaMints).values({ mint: M3, rwaId: 'gone', issuerId: 'old', symbol: 'OLD', updatedAt: new Date('2020-01-01T00:00:00Z') });
    const s: Source = { ...source(), failAsset: 'ccc' }; const redis = memRedis();
    const { job, cg } = mk(s, redis);
    await job.run();
    expect((await rows()).map((r) => r.mint)).toContain(M3);
    delete s.failAsset; cg.paths.length = 0;
    await job.run();
    expect(cg.paths.map((p) => p.path)).toEqual(['/rwas/list', '/rwas/ccc']);
    expect((await rows()).map((r) => r.mint).sort()).toEqual([M1, M2].sort());
  });

  it('a per-pass cap continues next time from where the last pass stopped and deletes only at the end of the cycle', async () => {
    await db.insert(rwaMints).values({ mint: M3, rwaId: 'gone', issuerId: 'old', symbol: 'OLD', updatedAt: new Date('2020-01-01T00:00:00Z') });
    const { job, cg, redis } = mk(source(), memRedis(), { maxAssetCalls: 2 });
    await job.run();
    expect(cg.paths.map((p) => p.path)).toEqual(['/rwas/list', '/rwas/aaa', '/rwas/bbb']);
    expect(JSON.parse(redis.m.get(RWA_STATE_KEY)!).after).toBe('bbb');
    expect((await rows()).map((r) => r.mint)).toContain(M3);
    await job.run();
    expect((await rows()).map((r) => r.mint).sort()).toEqual([M1, M2].sort());
  });

  it('a cycle that found no mint never wipes the table', async () => {
    await db.insert(rwaMints).values({ mint: M3, rwaId: 'gone', issuerId: 'old', symbol: 'OLD', updatedAt: new Date('2020-01-01T00:00:00Z') });
    const s = source(); s.list = []; 
    await mk(s).job.run();
    expect(await rows()).toHaveLength(1);
  });

  it('begin on a non-empty table with no cursor does not refresh now: the first pass is scheduled in 24 hours', async () => {
    const t = fakeTimer(); const full = mk(source(), memRedis(), { timer: t }); await db.insert(rwaMints).values({ mint: M3, rwaId: 'x', issuerId: 'y', symbol: 'Z' });
    await full.job.begin();
    expect(full.cg.paths).toEqual([]);
    expect(t.sets.map((x) => x.ms)).toEqual([RWA_REFRESH_MS]);
  });

  it('an empty table starts at once; after a capped pass of an unfinished cycle the next pass is in the catch-up interval and continues from the cursor; the pass that completes the cycle schedules 24 hours', async () => {
    const t = fakeTimer(); const { job, cg } = mk(source(), memRedis(), { maxAssetCalls: 2, timer: t });
    await job.begin();
    expect(cg.paths.map((p) => p.path)).toEqual(['/rwas/list', '/rwas/aaa', '/rwas/bbb']);
    expect(t.sets.map((x) => x.ms)).toEqual([RWA_CATCHUP_INTERVAL_MS]);
    cg.paths.length = 0;
    t.sets[0]!.fn(); await new Promise((r) => setTimeout(r, 200));
    expect(cg.paths.map((p) => p.path)).toEqual(['/rwas/list', '/rwas/ccc']);
    expect(t.sets.map((x) => x.ms)).toEqual([RWA_CATCHUP_INTERVAL_MS, RWA_REFRESH_MS]);
  });

  it('a governor refusal schedules the catch-up interval and makes no further call in that pass', async () => {
    const t = fakeTimer(); const { job, cg } = mk({ ...source(), refuseAfter: 2 }, memRedis(), { timer: t });
    await job.begin();
    expect(cg.paths).toHaveLength(2);
    expect(t.sets.map((x) => x.ms)).toEqual([RWA_CATCHUP_INTERVAL_MS]);
  });

  it('a restart with an unfinished cursor starts in catch-up mode even though the table is not empty; stop clears the pending timer', async () => {
    await db.insert(rwaMints).values({ mint: M3, rwaId: 'x', issuerId: 'y', symbol: 'Z' });
    const redis = memRedis(); redis.m.set(RWA_STATE_KEY, JSON.stringify({ after: 'aaa', cycleStart: '2026-12-13T00:00:00.000Z' }));
    const t = fakeTimer(); const { job, cg } = mk(source(), redis, { timer: t });
    await job.begin();
    expect(cg.paths.map((p) => p.path)).toEqual(['/rwas/list', '/rwas/bbb', '/rwas/ccc']);
    job.stop();
    expect(t.cleared).toEqual([1]);
  });

  const spaced = (): Source => { const s = source(); s.list = [{ id: 'aaa' }, { id: 'bb b' }, { id: 'ccc' }]; s.assets = { aaa: s.assets.aaa, 'bb b': asset('bb b', [{ symbol: 'bbx', platforms: { solana: M3 } }]), ccc: s.assets.ccc }; return s; };
  const oldRow = (updatedAt = new Date('2020-01-01T00:00:00Z')) => db.insert(rwaMints).values({ mint: M3, rwaId: 'bb b', issuerId: 'old', symbol: 'OLD', updatedAt });

  it('a 404 on one id (an id with a space, URL-encoded) does not stop the pass, the cursor passes it and its existing row survives a completed cycle', async () => {
    await oldRow();
    const s = { ...spaced(), failAsset: 'bb b', failStatus: 404 }; const { job, cg, redis } = mk(s);
    await job.run();
    expect(cg.paths.map((p) => p.path)).toEqual(['/rwas/list', '/rwas/aaa', '/rwas/bb%20b', '/rwas/ccc']);
    expect(JSON.parse(redis.m.get(RWA_STATE_KEY)!)).toMatchObject({ after: '', full: true });
    expect((await rows()).map((r) => r.mint).sort()).toEqual([M1, M2, M3].sort());
    expect(logs.info.at(-1)).toMatchObject({ skipped: 1, deleted: 0 });
  });

  it('a 200 without a tokens array is skipped likewise and its rows survive; a body with an empty tokens array is a real "no token" and its rows are deleted', async () => {
    await oldRow();
    const s = spaced(); s.assets['bb b'] = { id: 'bb b' };
    await mk(s).job.run();
    expect((await rows()).map((r) => r.mint)).toContain(M3);
    s.assets['bb b'] = asset('bb b', [{ symbol: 'bbx', platforms: { ethereum: '0x1' } }]);
    await mk(s, memRedis(), { now: () => new Date(Date.now() + 5000) }).job.run();
    expect((await rows()).map((r) => r.mint)).not.toContain(M3);
  });

  it('a 500 stops the pass at that id', async () => {
    const s = { ...spaced(), failAsset: 'bb b' }; const { job, cg, redis } = mk(s);
    await job.run();
    expect(cg.paths.map((p) => p.path)).toEqual(['/rwas/list', '/rwas/aaa', '/rwas/bb%20b']);
    expect(JSON.parse(redis.m.get(RWA_STATE_KEY)!).after).toBe('aaa');
  });

  const gate = () => { let open!: () => void; const p = new Promise<void>((r) => { open = r; }); let reached!: () => void; const at = new Promise<void>((r) => { reached = r; }); return { p, open, at, reached }; };

  it('stop during a pass: no further call, the rows read so far are written (upserts only), no timer', async () => {
    const g = gate(); const t = fakeTimer(); const s = { ...source(), hold: { aaa: g.p }, entered: { aaa: g.reached } };
    const { job, cg } = mk(s, memRedis(), { timer: t, maxAssetCalls: 3 });
    const b = job.begin(); await g.at; job.stop(); g.open(); await b;
    expect(cg.paths.map((p) => p.path)).toEqual(['/rwas/list', '/rwas/aaa']);
    expect((await rows()).map((r) => r.mint).sort()).toEqual([M1]);
    expect(t.sets).toEqual([]);
  });

  it('stop then begin during a pass leaves exactly one timer chain', async () => {
    const g = gate(); const t = fakeTimer(); const s = { ...source(), hold: { aaa: g.p }, entered: { aaa: g.reached } };
    const { job } = mk(s, memRedis(), { timer: t });
    const b1 = job.begin(); await g.at; job.stop();
    const b2 = job.begin(); await b2; g.open(); await b1;
    expect(t.sets).toHaveLength(1);
    expect(t.cleared).toEqual([]);
  });

  it('a Redis read error when loading the cursor is a failed pass, not "no cursor": the cursor is untouched, nothing is read, a retry is scheduled at the catch-up interval', async () => {
    await oldRow();
    const redis = memRedis(); const saved = JSON.stringify({ after: 'bbb', cycleStart: '2026-12-01T00:00:00.000Z', full: true }); redis.m.set(RWA_STATE_KEY, saved); redis.fail.get = true;
    const t = fakeTimer(); const { job, cg } = mk(source(), redis, { timer: t });
    await job.begin();
    expect(cg.paths).toEqual([]);
    expect(redis.m.get(RWA_STATE_KEY)).toBe(saved);
    expect(t.sets.map((x) => x.ms)).toEqual([RWA_CATCHUP_INTERVAL_MS]);
  });

  it('a pass that throws (write error) after the first full cycle retries in 24 hours, not 10 minutes', async () => {
    await oldRow();
    const redis = memRedis(); redis.m.set(RWA_STATE_KEY, JSON.stringify({ after: '', cycleStart: '2026-12-01T00:00:00.000Z', full: true }));
    const t = fakeTimer(); const { job } = mk(source(), redis, { timer: t });
    await job.begin();
    expect(t.sets.map((x) => x.ms)).toEqual([RWA_REFRESH_MS]);
    redis.fail.set = true; t.sets[0]!.fn(); await new Promise((r) => setTimeout(r, 300));
    expect(t.sets.map((x) => x.ms)).toEqual([RWA_REFRESH_MS, RWA_REFRESH_MS]);
  });

  it('a catch-up pass reads at most RWA_CATCHUP_ASSET_CALLS assets, a pass after the first full cycle RWA_MAX_ASSET_CALLS', async () => {
    const ids = Array.from({ length: 400 }, (_, i) => `a${String(i).padStart(3, '0')}`);
    const s = source(); s.list = ids.map((id) => ({ id })); s.assets = Object.fromEntries(ids.map((id) => [id, asset(id, [])]));
    const first = mk(s); await first.job.run();
    expect(first.cg.paths).toHaveLength(1 + RWA_CATCHUP_ASSET_CALLS);
    const redis = memRedis(); redis.m.set(RWA_STATE_KEY, JSON.stringify({ after: '', cycleStart: '2026-12-01T00:00:00.000Z', full: true }));
    const later = mk(s, redis); await later.job.run();
    expect(later.cg.paths).toHaveLength(1 + RWA_MAX_ASSET_CALLS);
  });


  // scry-9t0.100: the `stocks` feed document names stock tokens (quote side); the list has symbols only, so the asset is found by symbol (TSLAx -> TSLA).
  const feedDoc = (rows: Array<[string, string]>) => ({
    data: rows.map(([mint], i) => ({ id: `solana_pool${i}`, attributes: { address: `ScrySynthPool${i}1111111111111111111111111111`.slice(0, 43), reserve_in_usd: '1000' }, relationships: { quote_token: { data: { id: `solana_${mint}` } }, dex: { data: { id: 'x' } } } })),
    included: rows.map(([mint, symbol]) => ({ type: 'token', id: `solana_${mint}`, attributes: { address: mint, symbol } })),
  });
  const stockSource = (): Source => {
    const ids = Array.from({ length: 400 }, (_, i) => `a${String(i).padStart(3, '0')}`);
    const s = source();
    s.list = [...ids.map((id) => ({ id, symbol: id.toUpperCase() })), { id: 'zz-tesla', symbol: 'TSLA' }, { id: 'zz-nvidia', symbol: 'NVDA' }];
    s.assets = { ...Object.fromEntries(ids.map((id) => [id, asset(id, [])])), 'zz-tesla': asset('zz-tesla', [{ symbol: 'tslax', platforms: { solana: M1 } }]), 'zz-nvidia': asset('zz-nvidia', [{ symbol: 'nvdax', platforms: { solana: M3 } }]) };
    s.feed = feedDoc([[M1, 'TSLAx'], [M2, 'NVDAx']]); // M2 is shown by the feed but /rwas says the NVDA asset's Solana token is M3
    return s;
  };
  const asked = (cg: { paths: { path: string }[] }) => cg.paths.map((p) => p.path);

  it('empty table and a stocks feed document: the first step lists the feed\'s stocks outside the pace; a feed mint /rwas does not confirm is not listed', async () => {
    const s = stockSource(); const { job, cg } = mk(s);
    await job.run();
    expect((await rows()).map((r) => [r.mint, r.rwaId]).sort()).toEqual([[M1, 'zz-tesla'], [M3, 'zz-nvidia']].sort());
    expect((await rows()).some((r) => r.mint === M2)).toBe(false); // a hint is never a listing
    expect(asked(cg)).toContain('/rwas/zz-tesla');
    expect(asked(cg)).toHaveLength(1 + 2 + RWA_CATCHUP_ASSET_CALLS); // list + 2 hinted assets + the usual 60
    expect(s.feedCalls).toBe(1);
    expect(cg.paths.every((p) => p.priority === 3)).toBe(true);
  });

  it('after the first step the pace and the caps hold, hinted assets are not read again, and a restart resumes from the cursor', async () => {
    const s = stockSource(); const first = mk(s); await first.job.run();
    expect(JSON.parse(first.redis.m.get(RWA_STATE_KEY)!)).toMatchObject({ after: 'a059', hinted: ['zz-tesla', 'zz-nvidia'] });
    const second = mk(s, first.redis); await second.job.run(); // a new job instance on the same state = a restart
    const p = asked(second.cg);
    expect(p).toHaveLength(1 + RWA_CATCHUP_ASSET_CALLS);
    expect(p[1]).toBe('/rwas/a060');
    expect(p.some((x) => x.includes('zz-'))).toBe(false);
    expect(RWA_HINT_MAX).toBeLessThanOrEqual(20);
  });

  it('hinted assets are skipped when the cursor reaches them (no repeated work after a restart mid-cycle)', async () => {
    const s = stockSource(); const redis = memRedis(); redis.m.set(RWA_STATE_KEY, JSON.stringify({ after: 'a399', cycleStart: '2026-12-01T00:00:00.000Z', hinted: ['zz-tesla', 'zz-nvidia'] }));
    const { job, cg } = mk(s, redis); await job.run();
    expect(asked(cg)).toEqual(['/rwas/list']);
    expect(JSON.parse(redis.m.get(RWA_STATE_KEY)!)).toMatchObject({ after: '', full: true });
  });

  it('at most RWA_HINT_MAX assets are read out of order in one pass', async () => {
    const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const ids = Array.from({ length: 30 }, (_, i) => `zz${String(i).padStart(2, '0')}`);
    const fill = Array.from({ length: 100 }, (_, i) => `a${String(i).padStart(3, '0')}`);
    const s = source(); s.list = [...fill.map((id) => ({ id, symbol: id.toUpperCase() })), ...ids.map((id, i) => ({ id, symbol: `S${i}` }))];
    s.assets = Object.fromEntries([...fill, ...ids].map((id) => [id, asset(id, [])]));
    s.feed = feedDoc(ids.map((_, i) => [`ScrySynth${'1'.repeat(33)}${B58[i]}`, `S${i}x`]));
    const { job, redis } = mk(s); await job.run();
    expect(JSON.parse(redis.m.get(RWA_STATE_KEY)!).hinted).toHaveLength(RWA_HINT_MAX);
  });

  it('a completed first cycle: no feed call, no hints', async () => {
    const s = stockSource(); const redis = memRedis(); redis.m.set(RWA_STATE_KEY, JSON.stringify({ after: '', cycleStart: '2026-12-01T00:00:00.000Z', full: true }));
    const { job, cg } = mk(s, redis); await job.run();
    expect(s.feedCalls).toBeUndefined();
    expect(asked(cg)).toHaveLength(1 + RWA_MAX_ASSET_CALLS);
    expect(asked(cg)).not.toContain('/rwas/zz-tesla');
  });

  it('an unfinished first cycle logs one warning so an operator knows why stocks read red', async () => {
    const { job } = mk(stockSource()); await job.run();
    expect(logs.warn.filter((m) => m.includes('first cycle incomplete'))).toHaveLength(1);
  });

  it('a feed that cannot be read changes nothing: the pass is the old one', async () => {
    const s = stockSource(); s.feed = 'garbage';
    const { job, cg } = mk(s); await job.run();
    expect(asked(cg)).toHaveLength(1 + RWA_CATCHUP_ASSET_CALLS);
  });

  it('the job runs only when this process leads: composing the worker does nothing, startJobs (the leader callback) starts it, stopJobs stops the timer', async () => {
    const cg = fakeCg(source()); const f = fakeRpc(); const t = fakeTimer();
    const w = composeWorker({ db, redis: memRedis() as never, cg: cg as never, rpc: () => f.rpc, idl, signer: null, send: async () => {}, log, rwa: { redis: memRedis(), timer: t } });
    await new Promise((r) => setTimeout(r, 50));
    expect(cg.paths).toEqual([]);
    w.startJobs();
    await new Promise((r) => setTimeout(r, 300));
    w.stopJobs();
    expect(t.cleared).toHaveLength(1);
    expect(cg.paths.length).toBe(4);
  });
});
