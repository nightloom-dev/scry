import { ApiError, ExitPrepareResponse, routes } from '@scry/shared';
import { address, type Address } from '@solana/kit';
import { eq } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import fixture from '../../../../packages/shared/fixtures/exitPrepare.json';
import { buildApp } from '../api/app.js';
import { DAMM_V2_PROGRAM, estimateOut, parsePool, WSOL } from '../dex/damm-v2.js';
import { auditLog, executions, incidentEvents, incidents, tokenIndex, votes, watches } from '../db/schema.js';
import { guardPda, guardProgramId, loadIdl } from '../guard/ix.js';
import type { Rpc } from '../rpc/client.js';
import type { SkrConfig } from '../skr/skr.js';
import { createTestDb } from '../testdb.js';
import { acc, authDeps, BLOCKHASH, cgWith, decode, hangingCg, jwtFor, mintAcc, poolDataOf, rnd, SQRT, tokenAcc } from './testkit.js';
import { ata, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from './tx.js';

const idl = loadIdl();
const PROGRAM = guardProgramId(idl);
const USDC = rnd();
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const SYSTEM = '11111111111111111111111111111111';

type Tok = { mint: Address; pool: Address; vaultA: Address; vaultB: Address; program: Address; quote: Address; baseIsA: boolean; liquidity?: bigint; sqrtMax?: bigint };
const token = (o: Partial<Tok> = {}): Tok => ({ mint: rnd(), pool: rnd(), vaultA: rnd(), vaultB: rnd(), program: TOKEN_2022_PROGRAM, quote: WSOL, baseIsA: false, ...o });

/** Fake chain: the accounts a sale reads (pool, mint, quote vault, the wallet's token account, Guard accounts). */
function chain(toks: Tok[], wallet: string, balances: Map<string, bigint>, hang = false) {
  const accounts = new Map<string, ReturnType<typeof acc>>();
  const failing = new Set<string>(); // reading any of these addresses rejects like a timeout
  const ready = Promise.all(toks.map(async (t) => {
    accounts.set(t.pool, acc(poolDataOf(t), DAMM_V2_PROGRAM));
    accounts.set(t.mint, acc(mintAcc(), t.program));
    accounts.set(t.baseIsA ? t.vaultB : t.vaultA, acc(tokenAcc(40_000_000_000n), TOKEN_PROGRAM));
    const bal = balances.get(t.mint);
    if (bal !== undefined) accounts.set(await ata(address(wallet), t.mint, t.program), acc(tokenAcc(bal), t.program));
  }));
  const beh = { hook: undefined as undefined | ((method: string) => void), hangOn: new Set<string>(), statusDelayMs: 0, statusNull: false, readDelayMs: 0 };
  const wrap = <T>(method: string, addrs: string[], v: () => T) => ({
    send: async () => {
      beh.hook?.(method);
      if (hang || addrs.some((a) => beh.hangOn.has(a))) return new Promise<T>(() => {});
      if (method === 'getMultipleAccounts' && beh.readDelayMs) await new Promise((r) => setTimeout(r, beh.readDelayMs));
      if (method === 'getSignatureStatuses' && beh.statusDelayMs) await new Promise((r) => setTimeout(r, beh.statusDelayMs));
      if (addrs.some((a) => failing.has(a))) throw Object.assign(new Error('rpc timeout'), { name: 'TimeoutError' });
      return v();
    },
  });
  return {
    ready, accounts, failing, beh,
    setBalance: async (t: Tok, v: bigint) => { accounts.set(await ata(address(wallet), t.mint, t.program), acc(tokenAcc(v), t.program)); },
    rpc: {
      getMultipleAccounts: (addrs: Address[]) => wrap('getMultipleAccounts', addrs, () => ({ value: addrs.map((a) => accounts.get(a) ?? null) })),
      getAccountInfo: (a: Address) => wrap('getAccountInfo', [a], () => ({ value: accounts.get(a) ?? null })),
      getLatestBlockhash: (c: unknown) => { expect(c).toEqual({ commitment: 'confirmed' }); return wrap('getLatestBlockhash', [], () => ({ value: { blockhash: BLOCKHASH, lastValidBlockHeight: 1n } })); },
      getSignatureStatuses: () => wrap('getSignatureStatuses', [], () => ({ value: [beh.statusNull ? null : { err: null, confirmationStatus: 'confirmed', slot: 9n }] })),
    } as unknown as Rpc,
  };
}

const DB = process.env.SCRY_TEST_DATABASE_URL;
describe.skipIf(!DB)('exit prepare (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>;
  let db: PostgresJsDatabase;
  const apps: FastifyInstance[] = [];
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); });
  afterAll(async () => { await Promise.all(apps.map((a) => a.close())); await tdb.drop(); });

  /** One wallet with the given tokens; `armed` tokens get an active Guard row. Pool known to `findPool` unless `noPool`. */
  async function world(toks: Tok[], o: { balance?: bigint; armed?: Tok[]; noPool?: boolean; hang?: boolean; cg?: ReturnType<typeof cgWith>; budget?: number; balances?: Map<string, bigint>; limits?: { exitDeadlineMs?: number; exitMaxTxs?: number; now?: () => Date; confirmWaitMs?: number | undefined; skr?: SkrConfig } } = {}) {
    const wallet = rnd();
    const bal = o.balance ?? 1_000_000_000n;
    const c = chain(toks, wallet, new Map(toks.map((t) => [t.mint, o.balances?.get(t.mint) ?? bal])), o.hang);
    await c.ready;
    const pools = new Map(toks.map((t) => [t.mint as string, t.pool as string]));
    const app = buildApp({
      pingDb: async () => 1, pingRedis: async () => 1, auth: authDeps,
      trade: { db, rpc: () => c.rpc, cg: o.cg, idl, findPool: async (cl, m) => (cl === 'devnet' && !o.noPool ? pools.get(m) ?? null : null), confirmWaitMs: 0, rpcBudgetMs: o.budget ?? 200, ...o.limits },
    });
    apps.push(app);
    const rows: (typeof watches.$inferSelect)[] = [];
    for (const t of o.armed ?? []) {
      const [w] = await db.insert(watches).values({
        wallet, mint: t.mint, pool: t.pool, dex: 'damm_v2', cluster: 'devnet', mode: 'auto', sensitivity: 'normal', status: 'ARMED',
        guardPda: await guardPda(PROGRAM, address(wallet), t.mint), protectedAmount: bal, floorPct: 30, armedAt: new Date(1_000 + rows.length),
      }).returning();
      rows.push(w!);
      c.accounts.set(w!.guardPda!, acc(new Uint8Array(200), PROGRAM)); // the Guard account is live on chain
    }
    return { wallet, app, rows, bal, c };
  }
  const post = async (app: FastifyInstance, payload: unknown, as: string) =>
    app.inject({ method: 'POST', url: routes.exitPrepare.path, payload: payload as never, headers: { authorization: `Bearer ${await jwtFor(as)}` } });
  const body = (wallet: string, target: unknown, pct = 100) => ({ target, pct, cluster: 'devnet', wallet });
  const pos = (t: Tok) => ({ kind: 'position', mint: t.mint });
  const ok = async (r: Awaited<ReturnType<typeof post>>) => { expect(r.statusCode).toBe(200); return ExitPrepareResponse.parse(r.json()); };
  const err = (r: Awaited<ReturnType<typeof post>>) => [r.statusCode, ApiError.parse(r.json()).error.code];

  it('sells pct of the balance: swap accounts and amounts decoded (wSOL quote, Token-2022 base, 50%)', async () => {
    const t = token();
    const { wallet, app, bal } = await world([t]);
    const res = await ok(await post(app, body(wallet, pos(t), 50), wallet));
    expect(res.bundle.cluster).toBe('devnet');
    expect(res.bundle.transactions).toHaveLength(1);
    const x = res.bundle.transactions[0]!;
    expect(x.purpose).toBe('exit');
    const d = decode(x.tx);
    expect([d.version, d.payer, d.signatures]).toEqual([0, wallet, [null]]);
    // no Guard: [create wSOL account, swap, unwrap]
    expect(d.ixs.map((i) => i.program)).toEqual([ATA_PROGRAM, DAMM_V2_PROGRAM, TOKEN_PROGRAM]);
    const swap = d.ixs[1]!;
    const tokenAta = await ata(address(wallet), t.mint, TOKEN_2022_PROGRAM);
    const wsolAta = await ata(address(wallet), WSOL, TOKEN_PROGRAM);
    expect(swap.accounts).toHaveLength(14);
    expect(swap.accounts.slice(1, 12)).toEqual([t.pool, tokenAta, wsolAta, t.vaultA, t.vaultB, WSOL, t.mint, wallet, TOKEN_PROGRAM, TOKEN_2022_PROGRAM, DAMM_V2_PROGRAM]);
    const amount = bal / 2n;
    const out = estimateOut(parsePool(poolDataOf(t)), amount, false);
    const dv = new DataView(swap.data.buffer, swap.data.byteOffset);
    expect([dv.getBigUint64(8, true), dv.getBigUint64(16, true)]).toEqual([amount, (out * 9900n) / 10_000n]); // default 100 bps slippage
    expect(d.ixs[2]!.accounts).toEqual([wsolAta, wallet, wallet]); // the wSOL account is closed to the owner: unwrapped SOL
    expect(x.description).toEqual({ key: 'tx.exit', params: { symbol: `${t.mint.slice(0, 4)}…${t.mint.slice(-4)}` } });
    expect(res.expectedOutUsd).toBeNull(); // no price source
  });

  it('pct 1 and pct 100 sell 1% and all of the balance', async () => {
    const t = token();
    const { wallet, app, bal } = await world([t]);
    const amountOf = async (pct: number) => {
      const swap = decode((await ok(await post(app, body(wallet, pos(t), pct), wallet))).bundle.transactions[0]!.tx).ixs[1]!;
      return new DataView(swap.data.buffer, swap.data.byteOffset).getBigUint64(8, true);
    };
    expect(await amountOf(1)).toBe(bal / 100n);
    expect(await amountOf(100)).toBe(bal);
  });

  it('pct outside 1-100 is a 400, a foreign wallet 403, mainnet 501', async () => {
    const t = token();
    const { wallet, app } = await world([t]);
    for (const pct of [0, 0.5, 100.01, -5]) expect(err(await post(app, body(wallet, pos(t), pct), wallet))).toEqual([400, 'bad_request']);
    expect(err(await post(app, body(wallet, pos(t)), rnd()))).toEqual([403, 'wallet_mismatch']);
    expect(err(await post(app, { ...body(wallet, pos(t)), cluster: 'mainnet' }, wallet))).toEqual([501, 'mainnet_unsupported']);
  });

  it('no pool known is 404, zero balance is 400 nothing_to_sell, an unsupported pool is 409', async () => {
    const t = token();
    const a = await world([t], { noPool: true });
    expect(err(await post(a.app, body(a.wallet, pos(t)), a.wallet))).toEqual([404, 'pool_not_found']);
    const b = await world([t], { balance: 0n });
    expect(err(await post(b.app, body(b.wallet, pos(t)), b.wallet))).toEqual([400, 'nothing_to_sell']);
    const other = token(); // the pool of `t` does not trade `other`
    const c = await world([t]);
    const app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth: authDeps, trade: { db, rpc: () => chain([t, other], c.wallet, new Map()).rpc, idl, findPool: async () => t.pool } });
    apps.push(app);
    expect(err(await post(app, body(c.wallet, pos(other)), c.wallet))).toEqual([409, 'pool_unsupported']);
  });

  it('100% with an armed Guard cancels it first in the same transaction; a partial sale leaves it', async () => {
    const t = token();
    const { wallet, app } = await world([t], { armed: [t] });
    const guard = await guardPda(PROGRAM, address(wallet), t.mint);
    const full = (await ok(await post(app, body(wallet, pos(t), 100), wallet))).bundle.transactions[0]!;
    expect(full.refId).toBe(guard);
    const d = decode(full.tx);
    expect(d.ixs.map((i) => i.program)).toEqual([PROGRAM, ATA_PROGRAM, DAMM_V2_PROGRAM, TOKEN_PROGRAM]);
    expect([...d.ixs[0]!.data.subarray(0, 8)]).toEqual(idl.instructions.find((i) => i.name === 'cancel')!.discriminator);
    expect(d.ixs[0]!.accounts).toEqual([wallet, guard, await ata(address(wallet), t.mint, TOKEN_2022_PROGRAM), TOKEN_2022_PROGRAM]);
    const part = (await ok(await post(app, body(wallet, pos(t), 99), wallet))).bundle.transactions[0]!;
    expect(decode(part.tx).ixs.map((i) => i.program)).toEqual([ATA_PROGRAM, DAMM_V2_PROGRAM, TOKEN_PROGRAM]);
    expect(part.refId).toBe(guard);
  });

  it('non-wSOL quote: base is token A, the quote token stays in the owner account, no unwrap', async () => {
    const t = token({ quote: USDC, baseIsA: true, program: TOKEN_PROGRAM });
    const { wallet, app, bal } = await world([t], { cg: cgWith({ [WSOL]: '100' }) });
    const res = await ok(await post(app, body(wallet, pos(t), 100), wallet));
    const d = decode(res.bundle.transactions[0]!.tx);
    expect(d.ixs.map((i) => i.program)).toEqual([ATA_PROGRAM, DAMM_V2_PROGRAM]);
    const swap = d.ixs[1]!;
    expect(swap.accounts.slice(1, 8)).toEqual([t.pool, await ata(address(wallet), t.mint, TOKEN_PROGRAM), await ata(address(wallet), USDC, TOKEN_PROGRAM), t.vaultA, t.vaultB, t.mint, USDC]);
    expect(new DataView(swap.data.buffer, swap.data.byteOffset).getBigUint64(8, true)).toBe(bal);
    expect(res.expectedOutUsd).toBeNull(); // not a wSOL payout: no USD claim
    expect(d.ixs[0]!.program).toBe(ATA_PROGRAM);
    expect(d.ixs[0]!.accounts).toContain(SYSTEM);
  });

  it('expectedOutUsd is the sum of wSOL payouts at the CoinGecko SOL price', async () => {
    const [a, b] = [token(), token()];
    const { wallet, app, bal } = await world([a, b], { armed: [a, b], cg: cgWith({ [WSOL]: '100' }) });
    const res = await ok(await post(app, body(wallet, { kind: 'all' }), wallet));
    const lamports = estimateOut(parsePool(poolDataOf(a)), bal, false) + estimateOut(parsePool(poolDataOf(b)), bal, false);
    expect(res.expectedOutUsd).toBeCloseTo((Number(lamports) / 1e9) * 100, 6);
  });

  it('target all: three protected positions give three transactions in one bundle, stable order, each with its symbol', async () => {
    const toks = [token(), token(), token()];
    const { wallet, app, rows } = await world(toks, { armed: toks });
    await db.insert(tokenIndex).values({ mint: toks[1]!.mint, symbol: 'MOON', prefix8: 'p', suffix8: 's', source: 'test' });
    const res = await ok(await post(app, body(wallet, { kind: 'all' }), wallet));
    expect(res.bundle.transactions).toHaveLength(3);
    expect(res.bundle.transactions.map((x) => x.refId)).toEqual(rows.map((r) => r.guardPda));
    expect(res.bundle.transactions.map((x) => x.purpose)).toEqual(['exit', 'exit', 'exit']);
    expect(res.bundle.transactions[1]!.description).toEqual({ key: 'tx.exit', params: { symbol: 'MOON' } });
    expect(res.bundle.transactions.every((x) => decode(x.tx).ixs[0]!.program === PROGRAM)).toBe(true); // 100%: every Guard is cancelled
    const again = await ok(await post(app, body(wallet, { kind: 'all' }), wallet));
    expect(again.bundle.transactions.map((x) => x.refId)).toEqual(res.bundle.transactions.map((x) => x.refId));
  });

  it('target all with nothing protected is an error; positions with a finished or call-only watch are not sold', async () => {
    const [a, b] = [token(), token()];
    const w = await world([a, b]);
    expect(err(await post(w.app, body(w.wallet, { kind: 'all' }), w.wallet))).toEqual([404, 'no_protected_positions']);
    await db.insert(watches).values([
      { wallet: w.wallet, mint: a.mint, pool: a.pool, dex: 'damm_v2', cluster: 'devnet', mode: 'call_only', sensitivity: 'normal', status: 'CALL_ONLY' },
      { wallet: w.wallet, mint: b.mint, pool: b.pool, dex: 'damm_v2', cluster: 'devnet', mode: 'auto', sensitivity: 'normal', status: 'CANCELLED' },
    ]);
    expect(err(await post(w.app, body(w.wallet, { kind: 'all' }), w.wallet))).toEqual([404, 'no_protected_positions']);
  });

  it('target incident: the owner sells; another wallet, a missing id and a non-uuid are the same 404', async () => {
    const t = token();
    const { wallet, app, rows } = await world([t], { armed: [t] });
    const [inc] = await db.insert(incidents).values({ watchId: rows[0]!.id, level: '2', signals: { codes: ['S1'], symbol: null, drill: false }, headline: { key: 'h', params: {} }, callStatus: 'pending' }).returning();
    const res = await ok(await post(app, body(wallet, { kind: 'incident', incidentId: inc!.id }, 50), wallet));
    expect(res.bundle.transactions[0]).toMatchObject({ purpose: 'exit', refId: inc!.id });
    const thief = rnd();
    expect(err(await post(app, body(thief, { kind: 'incident', incidentId: inc!.id }), thief))).toEqual([404, 'not_found']);
    expect(err(await post(app, body(wallet, { kind: 'incident', incidentId: crypto.randomUUID() }), wallet))).toEqual([404, 'not_found']);
    expect(err(await post(app, body(wallet, { kind: 'incident', incidentId: 'nope' }), wallet))).toEqual([404, 'not_found']);
  });

  it('an RPC that never answers ends within the budget as 502 rpc_unavailable', async () => {
    const t = token();
    const { wallet, app } = await world([t], { hang: true, budget: 60 });
    const t0 = Date.now();
    expect(err(await post(app, body(wallet, pos(t)), wallet))).toEqual([502, 'rpc_unavailable']);
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it('a prepared response parses with the route schema and has the fixture shape', async () => {
    const t = token();
    const { wallet, app } = await world([t]);
    const res = await ok(await post(app, body(wallet, pos(t), 10), wallet));
    expect(Object.keys(res).sort()).toEqual(Object.keys(fixture).sort());
    expect(Object.keys(res.bundle.transactions[0]!).filter((k) => k !== 'refId').sort()).toEqual(Object.keys(fixture.bundle.transactions[0]!).sort());
    expect(routes.exitPrepare.response.parse(res)).toEqual(res);
  });

  // ---- the amount: integers, "full" means the whole balance, a dust amount says so
  it('a sale is full only when the amount equals the balance; a rounded-to-zero amount is "too small", not "no balance"', async () => {
    const t = token();
    const { wallet, app } = await world([t], { armed: [t] });
    const programs = async (pct: number) => decode((await ok(await post(app, body(wallet, pos(t), pct), wallet))).bundle.transactions[0]!.tx).ixs.map((i) => i.program);
    expect(await programs(100)).toEqual([PROGRAM, ATA_PROGRAM, DAMM_V2_PROGRAM, TOKEN_PROGRAM]);
    expect(await programs(99.999)).toEqual([ATA_PROGRAM, DAMM_V2_PROGRAM, TOKEN_PROGRAM]); // 99.999% is not 100%: the Guard stays
    const dust = await world([t], { balance: 5n });
    expect(err(await post(dust.app, body(dust.wallet, pos(t), 1), dust.wallet))).toEqual([400, 'amount_too_small']);
    expect(ApiError.parse((await post(dust.app, body(dust.wallet, pos(t), 1), dust.wallet)).json()).error.message).toContain('too small');
  });

  // ---- the Guard account must be on chain for `cancel` to go in
  it('a Guard already closed on chain: the 100% sale has no cancel, alone and inside target all', async () => {
    const [a, b] = [token(), token()];
    const { wallet, app, rows, c } = await world([a, b], { armed: [a, b] });
    c.accounts.delete(rows[0]!.guardPda!); // closed by close_stale or a cancel the server never heard about
    c.accounts.set(rows[1]!.guardPda!, acc(new Uint8Array(200), rnd())); // an account the program does not own is not the Guard either
    const one = decode((await ok(await post(app, body(wallet, pos(a)), wallet))).bundle.transactions[0]!.tx);
    expect(one.ixs.map((i) => i.program)).toEqual([ATA_PROGRAM, DAMM_V2_PROGRAM, TOKEN_PROGRAM]);
    const all = (await ok(await post(app, body(wallet, { kind: 'all' }), wallet))).bundle.transactions;
    expect(all.map((x) => decode(x.tx).ixs.map((i) => i.program))).toEqual([[ATA_PROGRAM, DAMM_V2_PROGRAM, TOKEN_PROGRAM], [ATA_PROGRAM, DAMM_V2_PROGRAM, TOKEN_PROGRAM]]);
  });

  // ---- drained pools
  it('zero liquidity is 409 no_liquidity, dust that pays 0 is 400 amount_too_small; minOut is never 0', async () => {
    const dead = token({ liquidity: 0n });
    const a = await world([dead]);
    expect(err(await post(a.app, body(a.wallet, pos(dead)), a.wallet))).toEqual([409, 'no_liquidity']);
    const t = token();
    const b = await world([t], { balance: 1n }); // one atom pays out 0 lamports: dust, the pool is fine
    expect(err(await post(b.app, body(b.wallet, pos(t)), b.wallet))).toEqual([400, 'amount_too_small']);
    const c = await world([t], { balance: 16n }); // 16 atoms pay 1 lamport: 99% of it floors to 0
    const swap = decode((await ok(await post(c.app, body(c.wallet, pos(t)), c.wallet))).bundle.transactions[0]!.tx).ixs[1]!;
    expect(new DataView(swap.data.buffer, swap.data.byteOffset).getBigUint64(16, true)).toBe(1n);
  });

  it('a sale beyond the price range is 409 no_liquidity, not "too small"', async () => {
    const t = token({ sqrtMax: SQRT + 1n }); // any sale moves the price above the pool's range
    const w = await world([t]);
    expect(err(await post(w.app, body(w.wallet, pos(t)), w.wallet))).toEqual([409, 'no_liquidity']);
  });

  it('every RPC call of a position has its own cap: two reads of 70 ms fit a 100 ms budget', async () => {
    const t = token();
    const w = await world([t], { budget: 100, limits: { exitDeadlineMs: 5_000 } });
    w.c.beh.readDelayMs = 70;
    expect((await post(w.app, body(w.wallet, pos(t)), w.wallet)).statusCode).toBe(200);
    w.c.beh.readDelayMs = 150; // one read over its own cap is still a 502
    expect(err(await post(w.app, body(w.wallet, pos(t)), w.wallet))).toEqual([502, 'rpc_unavailable']);
  });

  it('the estimate itself never divides by zero', () => {
    const p = parsePool(poolDataOf({ mint: rnd(), vaultA: rnd(), vaultB: rnd(), liquidity: 0n }));
    expect([estimateOut(p, 1000n, true), estimateOut(p, 1000n, false), estimateOut({ ...p, liquidity: 5n, sqrtPrice: 0n }, 1000n, true)]).toEqual([0n, 0n, 0n]);
  });

  // ---- target all: skip what cannot be sold
  it('target all sells what it can: zero balance, drained pool and RPC failure are skipped with one log line each', async () => {
    const [ok1, empty, dead, flaky, ok2] = [token(), token(), token({ liquidity: 0n }), token(), token()];
    const toks = [ok1, empty, dead, flaky, ok2];
    const w = await world(toks, { armed: toks, balances: new Map([[empty.mint, 0n]]) });
    w.c.failing.add(flaky.pool);
    const res = await ok(await post(w.app, body(w.wallet, { kind: 'all' }), w.wallet));
    expect(res.bundle.transactions.map((x) => x.refId)).toEqual([w.rows[0]!.guardPda, w.rows[4]!.guardPda]);
  });

  it('target all with nothing sellable answers the error of the first skipped position', async () => {
    const [empty, dead] = [token(), token({ liquidity: 0n })];
    const w = await world([empty, dead], { armed: [empty, dead], balances: new Map([[empty.mint, 0n]]) });
    expect(err(await post(w.app, body(w.wallet, { kind: 'all' }), w.wallet))).toEqual([400, 'nothing_to_sell']);
    const w2 = await world([dead], { armed: [dead] });
    expect(err(await post(w2.app, body(w2.wallet, { kind: 'all' }), w2.wallet))).toEqual([409, 'no_liquidity']);
  });

  it('target all: positions beyond the transaction cap are skipped', async () => {
    const toks = [token(), token(), token()];
    const capped = await world(toks, { armed: toks, limits: { exitMaxTxs: 2 } });
    expect((await ok(await post(capped.app, body(capped.wallet, { kind: 'all' }), capped.wallet))).bundle.transactions).toHaveLength(2);
  });

  it('target all: the deadline is checked per call as well as between positions (injected clock)', async () => {
    const toks = [token(), token(), token()];
    let ms = 1_000_000;
    const slow = await world(toks, { armed: toks, limits: { exitDeadlineMs: 1500, now: () => new Date(ms) } });
    slow.c.beh.hook = (m) => { if (m === 'getAccountInfo') ms += 1_000; }; // each Guard read costs a second
    const res = await ok(await post(slow.app, body(slow.wallet, { kind: 'all' }), slow.wallet));
    expect(res.bundle.transactions.map((x) => x.refId)).toEqual([slow.rows[0]!.guardPda, slow.rows[1]!.guardPda]); // the third is past the deadline
    ms = 1_000_000;
    const none = await world(toks, { armed: toks, limits: { exitDeadlineMs: 500, now: () => new Date(ms) } });
    none.c.beh.hook = (m) => { if (m === 'getLatestBlockhash') ms += 1_000; };
    expect(err(await post(none.app, body(none.wallet, { kind: 'all' }), none.wallet))).toEqual([502, 'rpc_unavailable']);
  });

  it('a call that hangs in the middle of a position ends at the deadline, not at the per-call budget', async () => {
    const toks = [token(), token()];
    const w = await world(toks, { armed: toks, budget: 5_000, limits: { exitDeadlineMs: 150 } });
    w.c.beh.hangOn.add(w.rows[0]!.guardPda!); // the Guard read of the first position never answers
    const t0 = Date.now();
    expect(err(await post(w.app, body(w.wallet, { kind: 'all' }), w.wallet))).toEqual([502, 'rpc_unavailable']);
    expect(Date.now() - t0).toBeLessThan(1_000);
    const one = await world([toks[0]!], { armed: [toks[0]!], budget: 5_000, limits: { exitDeadlineMs: 150 } });
    one.c.beh.hangOn.add(one.rows[0]!.guardPda!);
    const t1 = Date.now();
    expect(err(await post(one.app, body(one.wallet, pos(toks[0]!)), one.wallet))).toEqual([502, 'rpc_unavailable']);
    expect(Date.now() - t1).toBeLessThan(1_000);
  });

  it('a CoinGecko call that never answers does not hold the request past the deadline: expectedOutUsd is null', async () => {
    const t = token();
    const w = await world([t], { cg: hangingCg(), budget: 5_000, limits: { exitDeadlineMs: 300 } });
    const t0 = Date.now();
    const res = await ok(await post(w.app, body(w.wallet, pos(t)), w.wallet));
    expect(res.expectedOutUsd).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1_500);
  });

  // ---- tx/confirm of an exit
  const SIG = 'c'.repeat(87) + '1';
  const confirmAs = async (app: FastifyInstance, wallet: string, refId: string, cluster = 'devnet', signature = SIG) =>
    app.inject({ method: 'POST', url: routes.txConfirm.path, payload: { signature, purpose: 'exit', refId, cluster }, headers: { authorization: `Bearer ${await jwtFor(wallet)}` } });
  const incidentOf = async (watchId: string) => (await db.insert(incidents).values({ watchId, level: '2', signals: { codes: ['S1'], symbol: null, drill: false }, headline: { key: 'h', params: {} }, callStatus: 'pending' }).returning())[0]!;
  const statusOf = async (id: string) => (await db.select().from(watches).where(eq(watches.id, id)))[0]!.status;
  const eventsOf = (id: string) => db.select().from(incidentEvents).where(eq(incidentEvents.incidentId, id));

  it('confirm of a full incident exit: one timeline `tx` event, incident resolved, closed Guard cancelled, repeats are 200', async () => {
    const t = token();
    const { wallet, app, rows, c } = await world([t], { armed: [t] });
    const inc = await incidentOf(rows[0]!.id);
    c.accounts.delete(rows[0]!.guardPda!); await c.setBalance(t, 0n); // what the chain shows after the exit
    for (let i = 0; i < 2; i++) expect((await confirmAs(app, wallet, inc.id)).json()).toEqual({ status: 'confirmed', refId: inc.id });
    expect((await eventsOf(inc.id)).map((e) => [e.kind, (e.data as { tx: string }).tx])).toEqual([['tx', SIG]]);
    expect((await db.select().from(incidents).where(eq(incidents.id, inc.id)))[0]!.resolvedAt).not.toBeNull();
    expect(await statusOf(rows[0]!.id)).toBe('CANCELLED');
    const other = await confirmAs(app, wallet, crypto.randomUUID());
    expect([other.statusCode, other.json().error.code]).toEqual([404, 'unknown_ref']);
  });

  it('confirm by the id of an incident that is already closed (cancel, quiet, executed) answers 200, adds the event and does not reopen it', async () => {
    const t = token();
    const { wallet, app, rows, c } = await world([t], { armed: [t] });
    const inc = await incidentOf(rows[0]!.id);
    const closedAt = new Date('2026-01-01T00:00:00Z');
    await db.update(incidents).set({ resolvedAt: closedAt }).where(eq(incidents.id, inc.id));
    c.accounts.delete(rows[0]!.guardPda!); await c.setBalance(t, 0n);
    expect((await confirmAs(app, wallet, inc.id)).json()).toEqual({ status: 'confirmed', refId: inc.id });
    expect((await db.select().from(incidents).where(eq(incidents.id, inc.id)))[0]!.resolvedAt).toEqual(closedAt);
    expect((await eventsOf(inc.id)).map((e) => e.kind)).toEqual(['tx']);
  });

  it('a repeated confirm by Guard address after the row was cancelled answers 200 with the same refId', async () => {
    const t = token();
    const { wallet, app, rows, c } = await world([t], { armed: [t] });
    const guard = rows[0]!.guardPda!;
    c.accounts.delete(guard);
    for (let i = 0; i < 2; i++) expect((await confirmAs(app, wallet, guard)).json()).toEqual({ status: 'confirmed', refId: guard });
    expect(await statusOf(rows[0]!.id)).toBe('CANCELLED');
  });

  it('a partial exit: the Guard row stays armed, the incident gets the event and stays open', async () => {
    const t = token();
    const { wallet, app, rows } = await world([t], { armed: [t] }); // Guard account live, balance still positive
    const inc = await incidentOf(rows[0]!.id);
    expect((await confirmAs(app, wallet, inc.id)).json()).toEqual({ status: 'confirmed', refId: inc.id });
    expect((await confirmAs(app, wallet, rows[0]!.guardPda!, 'devnet', 'd'.repeat(87) + '1')).statusCode).toBe(200);
    expect(await statusOf(rows[0]!.id)).toBe('ARMED');
    expect((await eventsOf(inc.id)).map((e) => e.kind)).toEqual(['tx']);
    expect((await db.select().from(incidents).where(eq(incidents.id, inc.id)))[0]!.resolvedAt).toBeNull();
  });

  it('a failed balance read is 502 rpc_unavailable and nothing is written; the retry succeeds', async () => {
    const t = token();
    const { wallet, app, rows, c } = await world([t], { armed: [t] });
    const inc = await incidentOf(rows[0]!.id);
    c.accounts.delete(rows[0]!.guardPda!); await c.setBalance(t, 0n);
    const tokenAta = await ata(address(wallet), t.mint, t.program);
    c.failing.add(tokenAta);
    expect(err(await confirmAs(app, wallet, inc.id))).toEqual([502, 'rpc_unavailable']);
    expect(await eventsOf(inc.id)).toHaveLength(0);
    expect(await statusOf(rows[0]!.id)).toBe('ARMED');
    c.failing.delete(tokenAta);
    expect((await confirmAs(app, wallet, inc.id)).statusCode).toBe(200);
    expect(await eventsOf(inc.id)).toHaveLength(1);
  });

  it('confirm on another cluster than the row is 409 and changes nothing', async () => {
    const t = token();
    const { wallet, app, rows, c } = await world([t], { armed: [t] });
    const inc = await incidentOf(rows[0]!.id);
    c.accounts.delete(rows[0]!.guardPda!);
    for (const ref of [inc.id, rows[0]!.guardPda!]) expect(err(await confirmAs(app, wallet, ref, 'mainnet'))).toEqual([409, 'cluster_mismatch']);
    expect(await statusOf(rows[0]!.id)).toBe('ARMED');
    expect(await eventsOf(inc.id)).toHaveLength(0);
  });

  it('concurrent confirms of one signature leave one timeline event', async () => {
    const t = token();
    const { wallet, app, rows } = await world([t], { armed: [t] });
    const inc = await incidentOf(rows[0]!.id);
    const rs = await Promise.all(Array.from({ length: 6 }, () => confirmAs(app, wallet, inc.id)));
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(await eventsOf(inc.id)).toHaveLength(1);
  });

  it('a failed or sent keeper row does not count as executed: a confirmed exit that closed the Guard cancels the watch', async () => {
    const t = token();
    const { wallet, app, rows, c } = await world([t], { armed: [t] });
    await db.insert(executions).values([
      { watchId: rows[0]!.id, stage: 'A', signature: 'f'.repeat(40) + rnd(), status: 'failed' },
      { watchId: rows[0]!.id, stage: 'B', signature: 'g'.repeat(40) + rnd(), status: 'sent' },
    ]);
    c.accounts.delete(rows[0]!.guardPda!);
    expect((await confirmAs(app, wallet, rows[0]!.guardPda!)).statusCode).toBe(200);
    expect(await statusOf(rows[0]!.id)).toBe('CANCELLED');
  });

  it('confirm with the mint account gone settles: the position is gone, the balance is zero', async () => {
    const t = token();
    const { wallet, app, rows, c } = await world([t], { armed: [t] });
    const inc = await incidentOf(rows[0]!.id);
    c.accounts.delete(t.mint); c.accounts.delete(rows[0]!.guardPda!);
    for (let i = 0; i < 2; i++) expect((await confirmAs(app, wallet, inc.id)).statusCode).toBe(200);
    expect((await db.select().from(incidents).where(eq(incidents.id, inc.id)))[0]!.resolvedAt).not.toBeNull();
    expect(await statusOf(rows[0]!.id)).toBe('CANCELLED');
  });

  describe('tx/confirm total deadline (fake timers, every purpose)', () => {
    afterEach(() => { vi.useRealTimers(); });
    /** Answer time in fake milliseconds. The token is signed first: jose and the pool stay on real time. */
    async function timeOf(app: FastifyInstance, wallet: string, payload: unknown) {
      const authorization = `Bearer ${await jwtFor(wallet)}`;
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      const t0 = Date.now();
      const p = app.inject({ method: 'POST', url: routes.txConfirm.path, payload: payload as never, headers: { authorization } });
      let done: Awaited<typeof p> | undefined;
      let end = t0;
      void p.then((r) => { done = r; end = Date.now(); });
      // jump from timer to timer while the route waits on one; otherwise give real time to the database and the HTTP stack
      for (let n = 0; !done && n < 100_000; n++) {
        if (vi.getTimerCount() > 0) await vi.advanceTimersToNextTimerAsync();
        else await new Promise((r) => setImmediate(r));
      }
      return { res: done!, ms: end - t0 };
    }
    const sig = 'e'.repeat(87) + '1';
    
    it.each(['exit', 'cancel', 'update', 'arm'])('purpose %s: a node that answers "not yet" slowly gets a pending answer within about 23 s', async (purpose) => {
      const t = token();
      const { wallet, app, rows, c } = await world([t], { armed: [t], budget: 3_000, limits: { confirmWaitMs: undefined } });
      c.beh.statusDelayMs = 2_900; c.beh.statusNull = true; // each status call is slow, the signature never shows up
      const refId = purpose === 'exit' ? undefined : rows[0]!.guardPda!;
      if (purpose === 'arm') await db.insert(auditLog).values({ wallet, action: 'guard.arm.prepare', data: { guardId: refId, mint: t.mint, cluster: 'devnet', pool: t.pool, dex: 'damm_v2', sensitivity: 'normal', floorPct: 30 } });
      const { res, ms } = await timeOf(app, wallet, { signature: sig, purpose, refId, cluster: 'devnet' });
      expect([res.statusCode, res.json().status]).toEqual([200, 'pending']); // it reached the node and polled until the window closed
      expect(ms).toBeGreaterThanOrEqual(20_000);
      expect(ms).toBeLessThanOrEqual(23_100);
    });

    it('a hanging node answers 502 rpc_unavailable after one call budget (3 s), not 8 s', async () => {
      const t = token();
      const { wallet, app, c } = await world([t], { budget: 3_000, limits: { confirmWaitMs: undefined } });
      c.beh.statusDelayMs = 3_600_000; // longer than any budget
      const { res, ms } = await timeOf(app, wallet, { signature: sig, purpose: 'exit', cluster: 'devnet' });
      expect([res.statusCode, res.json().error.code]).toEqual([502, 'rpc_unavailable']);
      expect(ms).toBeLessThanOrEqual(3_100);
    });

    it('tip: the confirmed tip reaches the SKR mint read, which hangs and is cut at one call budget', async () => {
      const t = token();
      const skr = { mint: rnd(), cluster: 'devnet' as const };
      const { wallet, app, c } = await world([t], { budget: 3_000, limits: { confirmWaitMs: undefined, skr } });
      const [flag] = await db.insert(votes).values({ sgtMint: rnd(), mint: rnd(), label: 'danger', wallet: rnd(), confirmedAt: new Date() }).returning({ id: votes.id });
      c.beh.hangOn.add(skr.mint);
      const { res, ms } = await timeOf(app, wallet, { signature: sig, purpose: 'tip', refId: flag!.id, cluster: 'devnet' });
      expect([res.statusCode, res.json().error.code]).toEqual([502, 'rpc_unavailable']);
      expect(ms).toBeGreaterThanOrEqual(2_900);
      expect(ms).toBeLessThanOrEqual(3_100);
    });

    it('tip on another cluster than the SKR one is 409 cluster_mismatch', async () => {
      const t = token();
      const { wallet, app } = await world([t], { limits: { skr: { mint: rnd(), cluster: 'mainnet' } } });
      const r = await app.inject({ method: 'POST', url: routes.txConfirm.path, payload: { signature: sig, purpose: 'tip', refId: 'some-flag', cluster: 'devnet' }, headers: { authorization: `Bearer ${await jwtFor(wallet)}` } });
      expect(r.statusCode).toBe(409);
      expect(ApiError.parse(r.json()).error.code).toBe('cluster_mismatch');
    });
  });

  it('an executed Guard is never rewritten as a cancel by an exit confirm', async () => {
    const t = token();
    const { wallet, app, rows, c } = await world([t], { armed: [t] });
    await db.insert(executions).values({ watchId: rows[0]!.id, stage: 'A', signature: 's'.repeat(40) + rnd(), status: 'confirmed' });
    c.accounts.delete(rows[0]!.guardPda!);
    expect((await confirmAs(app, wallet, rows[0]!.guardPda!)).statusCode).toBe(200);
    expect(await statusOf(rows[0]!.id)).toBe('ARMED');
  });
});
