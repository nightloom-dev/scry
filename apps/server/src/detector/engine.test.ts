import { describe, expect, it } from 'vitest';
import { SignalEngine, type EngineEvent, type SignalId, type TrackMeta } from './engine.js';
import { AlarmBook, decideAction } from './escalation.js';
import { DEDUPE_MS } from './detector.config.js';

type Ev = EngineEvent extends infer T ? (T extends unknown ? Omit<T, 'object'> : never) : never;
const O = 'mainnet:M';
const S = 1000; // 1 s
const mk = (meta: TrackMeta) => { const e = new SignalEngine(); e.track(O, meta); return e; };
const levels = (e: SignalEngine, id: SignalId, evs: Ev[]) =>
  evs.flatMap((x) => e.ingest({ ...x, object: O } as EngineEvent)).filter((s) => s.id === id);
const last = (xs: { level: number }[]) => xs[xs.length - 1]?.level;
const res = (at: number, slot: number, b: number, q: number, quoteUsd?: number) => ({ type: 'reserve' as const, at, slot, base: b, quote: q, quoteUsd });
const px = (at: number, usd: number, reserveUsd?: number) => ({ type: 'price' as const, at, usd, reserveUsd });
let sigN = 0;
const sell = (at: number, wallet: string, amount: number, usd = 0) => ({ type: 'trade' as const, sig: `s${sigN++}`, at, side: 'sell' as const, wallet, amount, usd });
const buy = (at: number, wallet: string, amount: number, usd = 0) => ({ type: 'trade' as const, sig: `s${sigN++}`, at, side: 'buy' as const, wallet, amount, usd });

describe('S1 liquidity removal', () => {
  const run = (frac: number, meta: TrackMeta = { kind: 'pool' }, extra: Ev[] = []) =>
    last(levels(mk(meta), 'S1', [res(0, 1, 1000, 1000), ...extra, res(60 * S, 2, 1000 * (1 - frac), 1000 * (1 - frac))]));
  it('at, below and above the 10% threshold', () => {
    expect(run(0.0999)).toBeUndefined();
    expect(run(0.10)).toBe(2);
    expect(run(0.11)).toBe(2);
  });
  it('30% is L3, 29.9% is L2', () => { expect(run(0.299)).toBe(2); expect(run(0.30)).toBe(3); });
  it('remover in the insider set and >= 15% is L3; 14.9% stays L2; a stranger at 20% stays L2', () => {
    const rem = (p: string) => [{ type: 'liquidity' as const, at: 30 * S, kind: 'remove' as const, provider: p }];
    const meta = { kind: 'pool' as const, insiders: { INS: 'dev' } };
    expect(run(0.149, meta, rem('INS'))).toBe(2);
    expect(run(0.15, meta, rem('INS'))).toBe(3);
    expect(run(0.20, meta, rem('STRANGER'))).toBe(2);
  });
  it('one reserve falling alone (a swap) is not a removal; a drop over more than 2 minutes does not count', () => {
    expect(last(levels(mk({ kind: 'pool' }), 'S1', [res(0, 1, 1000, 1000), res(10 * S, 2, 1500, 700)]))).toBeUndefined();
    expect(last(levels(mk({ kind: 'pool' }), 'S1', [res(0, 1, 1000, 1000), res(100 * S, 2, 950, 950), res(300 * S, 3, 900, 900)]))).toBeUndefined();
  });
  it('a CoinGecko removal event with its share of the reserve counts, summed over the window', () => {
    const ev = (at: number, pct: number) => ({ type: 'liquidity' as const, at, kind: 'remove' as const, provider: 'X', pct });
    expect(last(levels(mk({ kind: 'pool' }), 'S1', [ev(0, 0.06), ev(30 * S, 0.0399)]))).toBeUndefined();
    expect(last(levels(mk({ kind: 'pool' }), 'S1', [ev(0, 0.06), ev(30 * S, 0.04)]))).toBe(2);
  });
  it('stale slot is ignored', () => {
    expect(last(levels(mk({ kind: 'pool' }), 'S1', [res(0, 5, 1000, 1000), res(10 * S, 4, 100, 100)]))).toBeUndefined();
  });
});

describe('S2 reserve anomaly (CP pool)', () => {
  const run = (frac: number, cp = true) => last(levels(mk({ kind: 'pool', cp }), 'S2', [res(0, 1, 1000, 1000), res(240 * S, 2, 1000 * (1 - frac), 1000 * (1 - frac))]));
  it('excess over the price-implied fall: > 10 pp L2, > 25 pp L3, thresholds themselves do not fire', () => {
    expect(run(0.10)).toBeUndefined();
    expect(run(0.11)).toBe(2);
    expect(run(0.25)).toBe(2);
    expect(run(0.26)).toBe(3);
  });
  it('a swap (reserves on the same price curve) explains itself; non-CP pools are skipped', () => {
    expect(last(levels(mk({ kind: 'pool', cp: true }), 'S2', [res(0, 1, 1000, 1000), res(60 * S, 2, 1200, 1000 / 1.2)]))).toBeUndefined();
    expect(run(0.5, false)).toBeUndefined();
  });
});

describe('S3 insider exit', () => {
  const ins = { A: 'dev', B: 'holder', C: 'holder', D: 'holder', E: 'holder' };
  const meta: TrackMeta = { kind: 'pool', insiders: ins, supply: 1_000_000, creator: 'A', creatorBalance: 10_000 };
  const base = res(0, 1, 1e6, 1e3, 10_000); // quote reserve = $10 000: 10% = $1000, 0.5% = $50
  it('USD share of the quote reserve: 999 no, 1000 L2', () => {
    expect(last(levels(mk(meta), 'S3', [base, sell(S, 'B', 1, 999)]))).toBeUndefined();
    const s = levels(mk(meta), 'S3', [base, sell(S, 'B', 1, 1000)]);
    expect(last(s)).toBe(2);
    expect(s[0]!.params).toMatchObject({ k: 1, n: 5, usd: 1000 });
  });
  it('supply share: 19 999 tokens no, 20 000 (2%) L2', () => {
    expect(last(levels(mk(meta), 'S3', [base, sell(S, 'B', 19_999)]))).toBeUndefined();
    expect(last(levels(mk(meta), 'S3', [base, sell(S, 'B', 20_000)]))).toBe(2);
  });
  it('three distinct insiders each at 0.5% of the quote reserve is L3 without a volume gate; $49 each is dust', () => {
    const three = (usd: number) => [base, sell(S, 'B', 1, usd), sell(2 * S, 'C', 1, usd), sell(3 * S, 'D', 1, usd)];
    expect(last(levels(mk(meta), 'S3', three(50)))).toBe(3);
    expect(last(levels(mk(meta), 'S3', three(49.9)))).toBeUndefined();
    expect(last(levels(mk(meta), 'S3', [base, sell(S, 'B', 1, 60), sell(2 * S, 'C', 1, 60)]))).toBeUndefined(); // two are not three
    expect(last(levels(mk(meta), 'S3', [base, sell(S, 'ZZZ', 500_000, 9000)]))).toBeUndefined(); // strangers
  });
  it('creator: cumulative over 24 h against the snapshot position, 499 of 1000 no, 500 L3', () => {
    const m = { ...meta, creatorBalance: 1000, supply: 1e9 };
    expect(last(levels(mk(m), 'S3', [sell(S, 'A', 499)]))).toBeUndefined();
    expect(last(levels(mk(m), 'S3', [sell(S, 'A', 500)]))).toBe(3);
    const H = 3_600_000;
    expect(last(levels(mk(m), 'S3', [sell(0, 'A', 300), sell(20 * H, 'A', 200)]))).toBe(3);
    expect(last(levels(mk(m), 'S3', [sell(0, 'A', 300), sell(25 * H, 'A', 200)]))).toBeUndefined();
  });
  it('sales older than 5 minutes leave the window', () => {
    expect(last(levels(mk(meta), 'S3', [base, sell(S, 'B', 15_000), sell(400 * S, 'C', 6000)]))).toBeUndefined();
  });
  it('old attribution events are dropped on arrival; `ago` is never negative (probe: 4% sales 6 h apart, newest first)', () => {
    const H = 3_600_000;
    const s = levels(mk(meta), 'S3', [sell(12 * H, 'B', 40_000), sell(6 * H, 'C', 40_000), sell(0, 'D', 40_000)]);
    expect(s.map((x) => x.level)).toEqual([2]);
    expect(s[0]!.params.ago).toBeGreaterThanOrEqual(0);
    expect(s[0]!.params.k).toBe(1);
  });
});

describe('late events (CoinGecko attribution carries old block times)', () => {
  it('an old removal event does not complete a slow reserve slide (probe: 20% over 50 min + one old remove)', () => {
    const e = mk({ kind: 'pool', insiders: { X: 'dev' } });
    const evs = Array.from({ length: 11 }, (_, i) => res(i * 5 * 60 * S, i + 1, 1000 - i * 20, 1000 - i * 20));
    const out = levels(e, 'S1', [...evs, { type: 'liquidity', at: 5 * 60 * S, kind: 'remove', provider: 'X', pct: 0.2 }]);
    expect(out).toEqual([]);
  });
  it('an event inside the window is accepted out of order', () => {
    const e = mk({ kind: 'pool' });
    expect(last(levels(e, 'S1', [res(0, 1, 1000, 1000), res(100 * S, 3, 800, 800), { type: 'liquidity', at: 90 * S, kind: 'remove', provider: 'Y', pct: 0.3 }]))).toBe(3);
  });
});

describe('S4 seller pressure', () => {
  const sellers = (n: number, usd: number) => Array.from({ length: n }, (_, i) => sell((i + 1) * S, `s${i}`, 1, usd / n));
  it('needs 3 sellers, ratio >= 3 and 2x volume', () => {
    expect(last(levels(mk({ kind: 'pool' }), 'S4', sellers(2, 500)))).toBeUndefined();
    expect(last(levels(mk({ kind: 'pool' }), 'S4', sellers(3, 500)))).toBe(1);
    expect(last(levels(mk({ kind: 'pool' }), 'S4', [buy(0, 'b', 1, 100), ...sellers(3, 200)]))).toBe(1);
    expect(last(levels(mk({ kind: 'pool' }), 'S4', [buy(0, 'b', 1, 100), ...sellers(3, 199)]))).toBeUndefined();
    expect(last(levels(mk({ kind: 'pool' }), 'S4', [buy(0, 'b', 1, 1), buy(0, 'c', 1, 1), ...sellers(3, 500)]))).toBeUndefined(); // 3 sellers vs 2 buyers
  });
  it('a 15% price drop within 5 minutes lifts it to L2; 14% does not', () => {
    const run = (p: number) => last(levels(mk({ kind: 'pool' }), 'S4', [px(0, 100), px(S / 2, p), ...sellers(3, 500)]));
    expect(run(85)).toBe(2);
    expect(run(86)).toBe(1);
  });
});

describe('S5 crash impulse', () => {
  const run = (p: number) => last(levels(mk({ kind: 'pool' }), 'S5', [px(0, 100), px(30 * S, p)]));
  it('-30% in 60 s: 29% no, 30% L3', () => { expect(run(71)).toBeUndefined(); expect(run(70)).toBe(3); expect(run(50)).toBe(3); });
  it('measured against the start of the window: +50% then -30% inside a minute (net +5%) does not fire', () => {
    expect(last(levels(mk({ kind: 'pool' }), 'S5', [px(0, 100), px(20 * S, 150), px(40 * S, 105)]))).toBeUndefined();
  });
  it('a slow slide does not count', () => {
    expect(last(levels(mk({ kind: 'pool' }), 'S5', [px(0, 100), px(30 * S, 85), px(100 * S, 70)]))).toBeUndefined();
  });
  it('works from the reserve stream too', () => {
    expect(last(levels(mk({ kind: 'pool' }), 'S5', [res(0, 1, 1000, 1000), res(20 * S, 2, 1500, 666)]))).toBe(3); // price 1 -> 0.444
  });
});

describe('S6 top holder sells', () => {
  const meta: TrackMeta = { kind: 'pool', topHolders: { H: 1000 } };
  it('25% of the position: 249 no, 250 L1 (also across several sales)', () => {
    expect(last(levels(mk(meta), 'S6', [sell(S, 'H', 249)]))).toBeUndefined();
    expect(last(levels(mk(meta), 'S6', [sell(S, 'H', 250)]))).toBe(1);
    expect(last(levels(mk(meta), 'S6', [sell(S, 'H', 150), sell(2 * S, 'H', 100)]))).toBe(1);
  });
  it('holder snapshots count, other wallets do not', () => {
    expect(last(levels(mk(meta), 'S6', [{ type: 'holder', at: S, wallet: 'H', balance: 700 }]))).toBe(1);
    expect(last(levels(mk(meta), 'S6', [sell(S, 'OTHER', 999)]))).toBeUndefined();
  });
});

describe('S7 depeg', () => {
  const series = (v: number, n = 11) => Array.from({ length: n }, (_, i) => px(i * 30 * S, v)); // 0..300 s
  const run = (evs: ReturnType<typeof px>[]) => last(levels(mk({ kind: 'stable' }), 'S7', evs));
  it('> 1% for 5 minutes is L2: exactly 1% no, 1.01% yes', () => { expect(run(series(0.99))).toBeUndefined(); expect(run(series(0.9899))).toBe(2); });
  it('not held for 5 minutes: no L2', () => {
    expect(run(series(0.985, 10))).toBeUndefined();
    expect(run([px(0, 1), px(60 * S, 0.98), ...series(0.98, 0).slice(0, 0)])).toBeUndefined();
  });
  it('> 3% needs two consecutive samples for L3; exactly 3% is L2 when held', () => {
    expect(run([px(0, 0.969)])).toBeUndefined();
    expect(run([px(0, 0.969), px(30 * S, 0.969)])).toBe(3);
    expect(run([px(0, 0.969), px(30 * S, 1), px(60 * S, 0.969)])).toBeUndefined();
    expect(run(series(0.97))).toBe(2);
  });
});

describe('S8 majors and SKR', () => {
  const run = (p: number) => last(levels(mk({ kind: 'major' }), 'S8', [px(0, 100), px(1800 * S, p)]));
  it('-10% L1, -15% L2, -25% L3 and the values just below', () => {
    expect(run(90.1)).toBeUndefined(); expect(run(90)).toBe(1); expect(run(85.1)).toBe(1); expect(run(85)).toBe(2); expect(run(75.1)).toBe(2); expect(run(75)).toBe(3);
  });
  it('a new insight is L1; stable and pool objects ignore S8', () => {
    expect(last(levels(mk({ kind: 'major' }), 'S8', [{ type: 'insight', at: 0, title: 't' }]))).toBe(1);
    expect(last(levels(mk({ kind: 'pool' }), 'S8', [px(0, 100), px(S, 10)]))).toBeUndefined();
  });
});

describe('escalation and dedupe', () => {
  it('matrix of SPEC 7.4 with A-4 (auto-exit only at L3), auto + ARMED', () => {
    const cell = (l: 1 | 2 | 3, s: string) => decideAction(l, s, 'auto', 'ARMED');
    expect([cell(1, 'quiet'), cell(1, 'normal'), cell(1, 'combat')]).toEqual(['bubble', 'silent', 'headsup']);
    expect([cell(2, 'quiet'), cell(2, 'normal'), cell(2, 'combat')]).toEqual(['silent', 'headsup', 'call']);
    expect([cell(3, 'quiet'), cell(3, 'normal'), cell(3, 'combat')]).toEqual(['call_autoexit', 'call_autoexit', 'call_autoexit']);
  });
  it('auto-exit only for an auto watch with status ARMED', () => {
    expect(decideAction(3, 'normal', 'call_only', 'CALL_ONLY')).toBe('call');
    expect(decideAction(3, 'normal', 'auto', 'NEEDS_RESIGN')).toBe('call');
    expect(decideAction(3, 'combat', 'auto', 'ARMED')).toBe('call_autoexit');
  });
  it('pin never goes beyond level 2 notifications', () => {
    expect([1, 2, 3].map((l) => decideAction(l as 1 | 2 | 3, 'combat', 'pin', 'CALL_ONLY'))).toEqual(['headsup', 'headsup', 'headsup']);
    expect(decideAction(3, 'quiet', 'pin', 'CALL_ONLY')).toBe('silent');
    expect(decideAction(1, 'quiet', 'pin', 'CALL_ONLY')).toBe('bubble');
  });
  it('unknown sensitivity falls back to normal', () => { expect(decideAction(2, 'weird', 'auto', 'ARMED')).toBe('headsup'); });
  it('one alarm per (watch, signal) within 10 minutes; higher level escalates; the window expires', () => {
    const b = new AlarmBook();
    expect(b.observe('w', 'S1', 2, 0)).toBe('new');
    expect(b.observe('w', 'S1', 2, 1000)).toBe('suppress');
    expect(b.observe('w', 'S1', 1, 2000)).toBe('suppress');
    expect(b.observe('w', 'S1', 3, 3000)).toBe('escalate');
    expect(b.observe('w', 'S1', 3, 4000)).toBe('suppress');
    expect(b.observe('w', 'S2', 2, 4000)).toBe('new');
    expect(b.observe('x', 'S1', 2, 4000)).toBe('new');
    expect(b.observe('w', 'S1', 3, 4000 + DEDUPE_MS)).toBe('new');
  });
});

describe('creator sales (S3) across snapshots and repeated listings', () => {
  const O = 'mainnet:CREATOR';
  const mk = (meta: Partial<import('./engine.js').TrackMeta> = {}) => { const e = new SignalEngine(); e.track(O, { kind: 'pool', insiders: { C: 'dev' }, creator: 'C', ...meta }); return e; };
  const sale = (sig: string, at: number, amount: number) => ({ type: 'trade' as const, object: O, sig, at, side: 'sell' as const, wallet: 'C', amount, usd: 0 });
  const HOUR = 3_600_000;

  it('the same signature listed again 31 minutes later is not counted twice', () => {
    const e = mk({ creatorBalance: 1000, snapshotAt: 0 });
    expect(e.ingest(sale('A', 0, 250)).filter((s) => s.id === 'S3')).toEqual([]);
    expect(e.ingest(sale('A', 0, 250)).filter((s) => s.id === 'S3')).toEqual([]);
    expect(e.ingest(sale('A', 0, 250)).filter((s) => s.id === 'S3')).toEqual([]);
    expect(e.ingest(sale('B', 31 * 60_000, 20)).filter((s) => s.id === 'S3')).toEqual([]); // 27% in total
  });

  it('34% sold, then the snapshot already shows 660: the next trade does not make 52%', () => {
    const e = mk({ creatorBalance: 1000, snapshotAt: 0 });
    expect(e.ingest(sale('A', 1000, 340)).filter((s) => s.id === 'S3')).toEqual([]);
    e.track(O, { kind: 'pool', insiders: { C: 'dev' }, creator: 'C', creatorBalance: 660, snapshotAt: 30 * 60_000 }); // the insider job refreshed it
    expect(e.ingest(sale('B', 31 * 60_000, 10)).filter((s) => s.id === 'S3')).toEqual([]); // 350 / 1000
  });

  it('510 of 1000 across a snapshot refresh fires level 3', () => {
    const e = mk({ creatorBalance: 1000, snapshotAt: 0 });
    e.ingest(sale('A', 1000, 340));
    e.track(O, { kind: 'pool', insiders: { C: 'dev' }, creator: 'C', creatorBalance: 660, snapshotAt: 30 * 60_000 });
    const s3 = e.ingest(sale('B', 31 * 60_000, 170)).filter((s) => s.id === 'S3');
    expect(s3.map((s) => s.level)).toEqual([3]);
  });

  it('a signature is forgotten only when its record leaves the 24 h window', () => {
    const e = mk({ creatorBalance: 1000, snapshotAt: 0 });
    e.ingest(sale('A', 0, 100));
    e.ingest(sale('B', 25 * HOUR, 1)); // window moved: A is gone from the records
    expect(e.ingest(sale('A', 0, 100))).toEqual([]); // too old on arrival
  });

  it('the signature set stays bounded: ordinary trades are forgotten after the S3 window, creator trades after 24 h', () => {
    const e = mk({ creatorBalance: 1_000_000, snapshotAt: 0 });
    const other = (i: number) => ({ type: 'trade' as const, object: O, sig: `o${i}`, at: i * 1000, side: 'buy' as const, wallet: 'X', amount: 1, usd: 0 });
    for (let i = 0; i < 3600; i++) e.ingest(other(i)); // one trade a second for an hour
    expect(e.signatureCount(O)).toBeLessThan(5 * 60 + 40); // 5 min window + at most one 30 s prune step
    e.ingest(sale('C0', 3_600_000, 1));
    for (let i = 3601; i < 3700; i++) e.ingest(other(i));
    expect(e.signatureCount(O)).toBeGreaterThan(100); // the creator's signature is still held
  });
});
