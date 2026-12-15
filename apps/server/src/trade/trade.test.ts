import { ApiError, routes } from '@scry/shared';
import { address, getAddressEncoder, getBase64Encoder, type Address } from '@solana/kit';
import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import type { CgClient } from '../cg/client.js';
import { createTestDb } from '../testdb.js';
import { DAMM_V2_PROGRAM, estimateOut, parsePool, WSOL } from '../dex/damm-v2.js';
import { buildIx, configPda, guardPda, guardProgramId, loadIdl, readGuard, type Idl } from '../guard/ix.js';
import type { Rpc } from '../rpc/client.js';
import { priceCheck } from './pricecheck.js';
import { QUOTE_TTL_MS } from './routes.js';
import { acc, authDeps, BLOCKHASH, cgWith, decode, jwtFor, mintAcc, poolDataOf, rnd, SQRT, tokenAcc } from './testkit.js';
import { ata, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from './tx.js';

const WALLET = rnd(), OTHER = rnd(), MINT = rnd(), POOL = rnd(), VAULT_A = rnd(), VAULT_B = rnd();
const idl = loadIdl();
const PROGRAM = guardProgramId(idl);

// A DAMM v2 pool: wSOL is token A, the training token B (9 decimals)
const poolData = () => poolDataOf({ mint: MINT, vaultA: VAULT_A, vaultB: VAULT_B });
const OUT = 1_520_000_000n; // simulated: what the buy leaves in the token account
type Sim = 'ok' | 'fail';
function fakeRpc(o: { sim?: Sim; statuses?: Map<string, unknown>; userBalance?: bigint; accounts?: Map<string, unknown>; statusError?: Error; calls?: unknown[]; hang?: boolean } = {}): Rpc {
  const wrap = <T>(v: T) => ({ send: async () => v });
  return {
    getMultipleAccounts: (addrs: Address[]) => wrap({ value: addrs.map((a) => {
      if (a === POOL) return acc(poolData(), DAMM_V2_PROGRAM);
      if (a === MINT) return acc(mintAcc(), TOKEN_2022_PROGRAM);
      if (a === VAULT_A) return acc(tokenAcc(40_000_000_000n), TOKEN_PROGRAM);
      return o.userBalance ? acc(tokenAcc(o.userBalance), TOKEN_2022_PROGRAM) : null; // the wallet's token account
    }) }),
    getAccountInfo: (a: string, cfg: unknown) => (o.calls?.push(cfg), o.hang && a !== MINT ? { send: () => new Promise(() => {}) } : wrap({ value: a === MINT ? acc(mintAcc(), TOKEN_2022_PROGRAM) : ((o.accounts?.get(a) as never) ?? null) })),
    getLatestBlockhash: (c: unknown) => { expect(c).toEqual({ commitment: 'confirmed' }); return wrap({ value: { blockhash: BLOCKHASH, lastValidBlockHeight: 1n } }); },
    simulateTransaction: () => ({ send: async () => {
      if (o.sim === 'fail') throw new Error('rpc down');
      return { value: { err: null, accounts: [acc(tokenAcc(OUT), TOKEN_2022_PROGRAM)] } };
    } }),
    getSignatureStatuses: (s: string[]) => ({ send: async () => { if (o.statusError) throw o.statusError; return { value: [o.statuses?.get(s[0]!) ?? null] }; } }),
  } as unknown as Rpc;
}

/** A `Guard` account laid out by the IDL (discriminator + fields in declared order). */
function guardAccount(g: { owner: string; mint: string; pool?: string; floor?: bigint; stageB?: boolean; trigger?: number; amount: bigint }, program: string = PROGRAM) {
  const out: number[] = [...idl.accounts!.find((a) => a.name === 'Guard')!.discriminator];
  const int = (x: bigint, n: number) => { for (let i = 0; i < n; i++) out.push(Number((x >> BigInt(8 * i)) & 0xffn)); };
  const key = (k: string) => out.push(...getAddressEncoder().encode(address(k)));
  out.push(1, 255); key(g.owner); key(g.mint); key(rnd()); key(g.pool ?? POOL); out.push(2); key(WSOL); out.push(0);
  int(g.floor ?? 123n, 16); out.push(g.stageB ? 1 : 0); int(BigInt(g.trigger ?? 0), 2); int(1n, 8); int(g.amount, 8); int(1n, 8); int(1n, 8);
  return acc(new Uint8Array(out), program as Address);
}

describe('DAMM v2 and IDL encoder (no services)', () => {
  it('parsePool reads the layout and rejects foreign accounts', () => {
    const p = parsePool(poolData());
    expect([p.tokenAMint, p.tokenBMint, p.tokenAVault, p.tokenBVault]).toEqual([WSOL, MINT, VAULT_A, VAULT_B]);
    expect(p.sqrtPrice).toBe(SQRT);
    expect(() => parsePool(new Uint8Array(1112))).toThrow('not a DAMM v2 pool');
  });

  it('estimateOut is close to spot for a small trade, in both directions', () => {
    const p = parsePool(poolData());
    const out = Number(estimateOut(p, 100_000_000n, true));
    expect(out / (1e8 * 15.2)).toBeGreaterThan(0.99);
    expect(out / (1e8 * 15.2)).toBeLessThan(1);
    const back = Number(estimateOut(p, 1_520_000_000n, false));
    expect(back / 1e8).toBeGreaterThan(0.99);
    expect(back / 1e8).toBeLessThan(1);
  });

  it('buildIx takes discriminator, account order, flags and arg layout from the IDL', async () => {
    const fake: Idl = {
      address: PROGRAM, instructions: [{ name: 'update', discriminator: [1, 2, 3, 4, 5, 6, 7, 8], accounts: [{ name: 'guard', writable: true }, { name: 'owner', signer: true }, { name: 'system_program', address: '11111111111111111111111111111111' }], args: [{ name: 'a', type: 'u16' }, { name: 'b', type: { array: ['u8', 2] } }, { name: 'c', type: 'bool' }] }],
    };
    const ix = buildIx(fake, PROGRAM, 'update', { guard: WALLET, owner: OTHER }, { a: 513, b: [7, 8], c: true });
    expect([...ix.data!]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 7, 8, 1]);
    expect(ix.accounts!.map((a) => [a.address, a.role])).toEqual([[WALLET, 1], [OTHER, 2], ['11111111111111111111111111111111', 0]]);
    expect(() => buildIx(fake, PROGRAM, 'update', { guard: WALLET }, { a: 1, b: [1, 2], c: false })).toThrow('missing account owner');
    expect(() => buildIx(fake, PROGRAM, 'update', { guard: WALLET, owner: OTHER }, { a: 1 })).toThrow('missing instruction argument');
    expect(await configPda(PROGRAM)).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  });

  it('the encoder rejects out-of-range integers instead of wrapping them', () => {
    const one = (type: string, v: unknown) => () => buildIx({ address: PROGRAM, instructions: [{ name: 'x', discriminator: [0], accounts: [], args: [{ name: 'a', type }] }] }, PROGRAM, 'x', {}, { a: v });
    expect(one('u64', (1n << 64n) - 1n)).not.toThrow();
    expect(one('u64', (1n << 64n) + 1n)).toThrow('out of range');
    expect(one('u64', -1n)).toThrow('out of range');
    expect(one('u8', 256)).toThrow('out of range');
    expect(one('i64', -1n)).not.toThrow();
    expect(one('i64', 1n << 63n)).toThrow('out of range');
  });

  it('readGuard decodes by the IDL type and refuses foreign data', () => {
    const g = readGuard(idl, new Uint8Array(getBase64Encoder().encode(guardAccount({ owner: WALLET, mint: MINT, amount: 77n, stageB: true, trigger: 3000 }).data[0] as string)));
    expect(g).toMatchObject({ owner: WALLET, mint: MINT, pool: POOL, protectedAmount: 77n, stageB: true, bTriggerBps: 3000, floorQ64: 123n });
    expect(readGuard(idl, new Uint8Array(200))).toBeNull();
  });

  it('priceCheck follows its thresholds', () => {
    const base = { deviationBps: 10, impactPct: 0.5, poolSharePct: 1, verdictLevel: null } as const;
    expect(priceCheck(base)).toEqual({ check: 'OK', reasons: [] });
    expect(priceCheck({ ...base, deviationBps: null })).toEqual({ check: 'WARN', reasons: [{ key: 'check.no_reference', params: {} }] });
    expect(priceCheck({ ...base, deviationBps: 101 }).check).toBe('WARN');
    expect(priceCheck({ ...base, deviationBps: 501 })).toEqual({ check: 'BLOCK', reasons: [{ key: 'check.deviation', params: { bps: 501 } }] });
    expect(priceCheck({ ...base, impactPct: 3.1 }).check).toBe('WARN');
    expect(priceCheck({ ...base, impactPct: 10.1 }).check).toBe('BLOCK');
    expect(priceCheck({ ...base, poolSharePct: 5.1 }).reasons[0]!.key).toBe('check.pool_share');
    expect(priceCheck({ ...base, verdictLevel: 'DANGER' })).toMatchObject({ check: 'WARN', reasons: [{ key: 'check.verdict_danger' }] });
  });
});


const DB = process.env.SCRY_TEST_DATABASE_URL;
describe.skipIf(!DB)('trade routes (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>;
  let db: PostgresJsDatabase;
  const apps: FastifyInstance[] = [];

  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); });
  afterAll(async () => { await Promise.all(apps.map((a) => a.close())); await tdb.drop(); });

  const mk = (o: { rpc?: Rpc; cg?: CgClient; pool?: string | null; heartbeat?: () => Promise<string | null> } = {}) => {
    const app = buildApp({
      pingDb: async () => 1, pingRedis: async () => 1, auth: authDeps,
      trade: {
        db, rpc: () => o.rpc ?? fakeRpc(), cg: o.cg, idl, findPool: async (c, m) => (c === 'devnet' && m === MINT && o.pool !== null ? POOL : null),
        confirmWaitMs: 0, rpcBudgetMs: 50, now: () => new Date('2026-12-11T19:30:00.000Z'), heartbeat: o.heartbeat,
      },
    });
    apps.push(app);
    return app;
  };
  const call = async (app: FastifyInstance, method: 'GET' | 'POST', url: string, payload?: unknown, wallet: string | null = WALLET) =>
    app.inject({ method, url, payload: payload as never, headers: wallet ? { authorization: `Bearer ${await jwtFor(wallet)}` } : {} });
  const quoteBody = (arm: unknown = null, wallet: string = WALLET) => ({ mint: MINT, cluster: 'devnet', wallet, amount: { value: 0.1, unit: 'SOL' }, arm });
  const ARM = { floorPct: null, stageB: true, sensitivity: 'normal' };
  const sig = (c: string) => c.repeat(87) + '1';
  const OK = { err: null, confirmationStatus: 'confirmed', slot: 777n };
  const guardOf = (w: string) => guardPda(PROGRAM, address(w), address(MINT));
  const list = async (app: FastifyInstance, w = WALLET) => routes.guards.response.parse((await call(app, 'GET', '/v1/guards?cluster=devnet', undefined, w)).json()).guards;
  const confirm = (app: FastifyInstance, purpose: string, refId: string | undefined, signature: string, w = WALLET) =>
    call(app, 'POST', routes.txConfirm.path, { signature, purpose, refId, cluster: 'devnet' }, w);

  it('quote with arm returns [buy, arm]: two independent v0 transactions with the expected programs and metas', async () => {
    const w = rnd();
    const app = mk();
    const r = await call(app, 'POST', routes.tradeQuote.path, quoteBody(ARM, w), w);
    expect(r.statusCode).toBe(200);
    const q = routes.tradeQuote.response.parse(r.json());
    expect(q).toMatchObject({ inLamports: '100000000', outAmount: OUT.toString(), outDecimals: 9, floorPct: 30, guardSupported: true, expectedOutUi: null, refPriceUsd: null, deviationBps: null, lossUsd: null, verdictLevel: null });
    expect(q.check).toBe('WARN');
    expect(q.checkReasons).toEqual([{ key: 'check.no_reference', params: {} }]);
    expect(Date.parse(q.expiresAt) - Date.parse('2026-12-11T19:30:00.000Z')).toBe(QUOTE_TTL_MS);
    const [buy, arm] = q.bundle!.transactions;
    expect([buy!.purpose, arm!.purpose]).toEqual(['buy', 'arm']);
    expect(buy!.refId).toBe(q.quoteId);

    const b = decode(buy!.tx);
    expect(b.version).toBe(0);
    expect(b.payer).toBe(w);
    expect(b.signatures).toEqual([null]);
    const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
    expect(b.ixs.map((i) => i.program)).toEqual([ATA_PROGRAM, '11111111111111111111111111111111', TOKEN_PROGRAM, ATA_PROGRAM, DAMM_V2_PROGRAM, TOKEN_PROGRAM]);
    const swap = b.ixs[4]!;
    const wsolAta = await ata(address(w), WSOL, TOKEN_PROGRAM);
    const tokenAta = await ata(address(w), address(MINT), TOKEN_2022_PROGRAM);
    expect(swap.accounts).toHaveLength(14);
    expect(swap.accounts.slice(1, 8)).toEqual([POOL, wsolAta, tokenAta, VAULT_A, VAULT_B, WSOL, MINT]);
    expect(swap.accounts[8]).toBe(w);
    const sv = new DataView(swap.data.buffer, swap.data.byteOffset);
    expect([sv.getBigUint64(8, true), sv.getBigUint64(16, true)]).toEqual([100_000_000n, (OUT * 9900n) / 10_000n]); // default 100 bps slippage

    const a = decode(arm!.tx);
    expect(a.version).toBe(0);
    expect(a.payer).toBe(w);
    expect(a.ixs.map((i) => i.program)).toEqual([ATA_PROGRAM, PROGRAM]);
    const guard = await guardOf(w);
    expect(arm!.refId).toBe(guard);
    const ix = a.ixs[1]!;
    expect([...ix.data.subarray(0, 8)]).toEqual(idl.instructions.find((i) => i.name === 'arm')!.discriminator);
    expect(ix.accounts).toEqual([w, await configPda(PROGRAM), guard, MINT, tokenAta, WSOL, POOL, VAULT_A, TOKEN_2022_PROGRAM, '11111111111111111111111111111111']);
    // args p: floor_q64 u128, stage_b_enabled bool, b_trigger_bps u16, protected_amount u64
    const dv = new DataView(ix.data.buffer, ix.data.byteOffset);
    expect([ix.data[24], dv.getUint16(25, true), dv.getBigUint64(27, true)]).toEqual([1, 3000, OUT]);
    const floor = dv.getBigUint64(8, true) + (dv.getBigUint64(16, true) << 64n);
    expect(Number(floor) / 2 ** 64).toBeCloseTo((1 / 15.2) * 0.7, 6); // 30% below spot, quote (wSOL) atoms per base atom
  });

  it('devnet feeUsd: network fee per transaction of the bundle (no priority fee), at the SOL price; null without a price or a bundle', async () => {
    const w = rnd();
    const cg = cgWith({ [WSOL]: '100' });
    const fee = async (app: FastifyInstance, arm: unknown) => routes.tradeQuote.response.parse((await call(app, 'POST', routes.tradeQuote.path, quoteBody(arm, w), w)).json()).feeUsd;
    expect(await fee(mk({ cg }), null)).toBeCloseTo((5000 / 1e9) * 100, 12);
    expect(await fee(mk({ cg }), ARM)).toBeCloseTo((10_000 / 1e9) * 100, 12);
    expect(await fee(mk(), null)).toBeNull();
  });

  it('quote without arm is [buy]; simulation failure falls back to the pool estimate', async () => {
    const app = mk({ rpc: fakeRpc({ sim: 'fail' }) });
    const q = routes.tradeQuote.response.parse((await call(app, 'POST', routes.tradeQuote.path, quoteBody())).json());
    expect(q.bundle!.transactions.map((t) => t.purpose)).toEqual(['buy']);
    expect(q.floorPct).toBeNull();
    expect(Number(q.outAmount) / (1e8 * 15.2)).toBeGreaterThan(0.99);
    expect(Number(q.outAmount) / (1e8 * 15.2)).toBeLessThan(1);
  });

  it('BLOCK returns bundle null with the dollar loss; a CoinGecko price enables the deviation check', async () => {
    const cg = cgWith({ [WSOL]: '150', [MINT]: '0.0131' });
    const q = routes.tradeQuote.response.parse((await call(mk({ cg }), 'POST', routes.tradeQuote.path, quoteBody(ARM))).json());
    expect(q).toMatchObject({ check: 'BLOCK', bundle: null, refPriceUsd: 0.0131 });
    expect(q.checkReasons[0]).toMatchObject({ key: 'check.deviation' });
    expect(q.deviationBps).toBeGreaterThan(500);
    expect(q.lossUsd).toBeGreaterThan(0);
    const ok = routes.tradeQuote.response.parse((await call(mk({ cg: cgWith({ [WSOL]: '150', [MINT]: String((0.1 * 150) / 1.52 * 0.99) }) }), 'POST', routes.tradeQuote.path, quoteBody())).json());
    expect(ok.check).toBe('OK');
    expect(ok.bundle).not.toBeNull();
  });

  it('refuses mainnet, a foreign wallet, a missing token and an unknown pool with ApiError bodies', async () => {
    const app = mk();
    const err = async (r: ReturnType<typeof call>) => { const x = await r; return [x.statusCode, ApiError.parse(x.json()).error.code]; };
    expect(await err(call(app, 'POST', routes.tradeQuote.path, { ...quoteBody(), cluster: 'mainnet' }))).toEqual([501, 'mainnet_unsupported']);
    expect(await err(call(app, 'POST', routes.tradeQuote.path, quoteBody(), OTHER))).toEqual([403, 'wallet_mismatch']);
    expect(await err(call(app, 'POST', routes.tradeQuote.path, quoteBody(), null))).toEqual([401, 'unauthorized']);
    expect(await err(call(app, 'POST', routes.tradeQuote.path, { nope: 1 }))).toEqual([400, 'bad_request']);
    expect(await err(call(mk({ pool: null }), 'POST', routes.tradeQuote.path, quoteBody()))).toEqual([404, 'pool_not_found']);
    expect(await err(call(app, 'POST', routes.tradeQuote.path, { ...quoteBody(), amount: { value: 10, unit: 'USD' } }))).toEqual([503, 'price_unavailable']);
  });

  it('only RPC failures become 502; other errors are a 500', async () => {
    const t = async (e: Error) => (await confirm(mk({ rpc: fakeRpc({ statusError: e }) }), 'buy', undefined, sig('f'))).statusCode;
    expect(await t(new TypeError('fetch failed'))).toBe(502);
    expect(await t(new Error('boom'))).toBe(500);
  });

  /** Arms `w` through the quote route and confirms it on a fake chain that holds the matching Guard account. */
  async function armed(w: string, accounts: Map<string, unknown>, statuses: Map<string, unknown>, amount = OUT, signature = sig('a')) {
    const app = mk({ rpc: fakeRpc({ statuses, accounts }) });
    const q = routes.tradeQuote.response.parse((await call(app, 'POST', routes.tradeQuote.path, quoteBody({ ...ARM, floorPct: 27 }, w), w)).json());
    const guard = q.bundle!.transactions[1]!.refId!;
    accounts.set(guard, guardAccount({ owner: w, mint: MINT, amount, floor: 999n, stageB: true, trigger: 3000 }));
    statuses.set(signature, OK);
    return { app, guard, q };
  }

  it('guard lifecycle: arm confirm (twice), list with on-chain values, update, cancel, re-arm', async () => {
    const w = rnd();
    const accounts = new Map<string, unknown>(), statuses = new Map<string, unknown>();
    const { app, guard } = await armed(w, accounts, statuses);
    expect(await list(app, w)).toEqual([]);
    expect((await confirm(app, 'arm', guard, sig('9'), w)).json()).toEqual({ status: 'pending', refId: guard }); // not on chain yet
    expect(await list(app, w)).toEqual([]);

    const first = await confirm(app, 'arm', guard, sig('a'), w);
    expect(routes.txConfirm.response.parse(first.json())).toEqual({ status: 'confirmed', refId: guard });
    const again = await confirm(app, 'arm', guard, sig('a'), w); // ADR-0015: the repeat is a 200 with the same answer
    expect([again.statusCode, again.json()]).toEqual([200, first.json()]);
    const g = await list(app, w);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ id: guard, mint: MINT, pool: POOL, dex: 'damm_v2', status: 'ARMED', protectedAmount: OUT.toString(), params: { floorPct: 27, stageB: true, sensitivity: 'normal' }, executedTx: null });
    expect((await db.execute(sql`select floor_q64 from watches where guard_pda = ${guard}`))[0]).toEqual({ floor_q64: '999' }); // from the account, not the client
    expect(await list(app, OTHER)).toEqual([]);
    // a second arm is refused, by the quote and by prepare
    expect((await call(app, 'POST', routes.tradeQuote.path, quoteBody(ARM, w), w)).statusCode).toBe(409);
    expect((await call(app, 'POST', routes.guardPrepare.path, { mint: MINT, cluster: 'devnet', wallet: w, params: ARM }, w)).statusCode).toBe(409);
    expect((await confirm(app, 'arm', rnd(), sig('a'), w)).statusCode).toBe(404);
    expect((await confirm(app, 'arm', undefined, sig('a'), w)).statusCode).toBe(400);

    // update builds a real instruction; its values come from the account after confirm
    const up = routes.guardUpdatePrepare.response.parse((await call(app, 'POST', `/v1/guards/${guard}/update/prepare`, { params: { floorPct: 40, stageB: false, sensitivity: 'quiet' }, amount: '1000' }, w)).json());
    expect(up.floorPct).toBe(40);
    const uix = decode(up.bundle.transactions[0]!.tx).ixs[0]!;
    const tokenAta = await ata(address(w), address(MINT), TOKEN_2022_PROGRAM);
    expect([uix.program, [...uix.data.subarray(0, 8)], uix.accounts]).toEqual([PROGRAM, idl.instructions.find((i) => i.name === 'update')!.discriminator, [w, guard, MINT, tokenAta, TOKEN_2022_PROGRAM]]);
    expect(new DataView(uix.data.buffer, uix.data.byteOffset).getBigUint64(27, true)).toBe(1000n);
    accounts.set(guard, guardAccount({ owner: w, mint: MINT, amount: 1000n, floor: 555n }));
    statuses.set(sig('b'), OK);
    expect((await confirm(app, 'update', guard, sig('b'), w)).json().status).toBe('confirmed');
    expect((await list(app, w))[0]).toMatchObject({ protectedAmount: '1000', params: { floorPct: 40, stageB: false, sensitivity: 'quiet' } });
    expect((await call(app, 'POST', `/v1/guards/${rnd()}/update/prepare`, { params: ARM }, w)).statusCode).toBe(404);
    expect((await call(app, 'POST', `/v1/guards/${guard}/update/prepare`, { params: ARM, amount: (1n << 64n).toString() + '1' }, w)).statusCode).toBe(400);

    // cancel: the account is closed
    const cp = routes.guardCancelPrepare.response.parse((await call(app, 'POST', `/v1/guards/${guard}/cancel/prepare`, {}, w)).json());
    const cix = decode(cp.bundle.transactions[0]!.tx).ixs[0]!;
    expect([cix.program, cix.accounts, cp.floorPct]).toEqual([PROGRAM, [w, guard, tokenAta, TOKEN_2022_PROGRAM], undefined]);
    accounts.delete(guard);
    statuses.set(sig('c'), OK);
    for (let i = 0; i < 2; i++) {
      const r = await confirm(app, 'cancel', guard, sig('c'), w);
      expect([r.statusCode, r.json()]).toEqual([200, { status: 'confirmed', refId: guard }]);
    }
    expect((await list(app, w))[0]!.status).toBe('CANCELLED');

    // re-arm the same token, then repeat the OLD cancel and the OLD arm: neither touches the new guard
    const q2 = routes.tradeQuote.response.parse((await call(app, 'POST', routes.tradeQuote.path, quoteBody(ARM, w), w)).json());
    expect(q2.bundle!.transactions).toHaveLength(2);
    accounts.set(guard, guardAccount({ owner: w, mint: MINT, amount: 42n }));
    statuses.set(sig('d'), OK);
    expect((await confirm(app, 'arm', guard, sig('d'), w)).json().status).toBe('confirmed');
    const stale = await confirm(app, 'cancel', guard, sig('c'), w);
    expect([stale.statusCode, stale.json().status]).toEqual([200, 'confirmed']);
    expect((await confirm(app, 'arm', guard, sig('a'), w)).statusCode).toBe(200);
    const now = await list(app, w);
    expect(now.map((x) => [x.status, x.protectedAmount]).sort()).toEqual([['ARMED', '42'], ['CANCELLED', '1000']]);
  });

  it('the chain decides: another wallet, a foreign program, a different owner or mint, a missing account', async () => {
    const A = rnd(), B = rnd();
    const accounts = new Map<string, unknown>(), statuses = new Map<string, unknown>();
    const { app, guard: guardA } = await armed(A, accounts, statuses, OUT, sig('1'));
    // B prepares its own arm, then confirms A's public signature against B's own refId
    const qB = routes.tradeQuote.response.parse((await call(app, 'POST', routes.tradeQuote.path, quoteBody(ARM, B), B)).json());
    const guardB = qB.bundle!.transactions[1]!.refId!;
    const probe = await confirm(app, 'arm', guardB, sig('1'), B);
    expect([probe.statusCode, ApiError.parse(probe.json()).error.code]).toEqual([409, 'guard_account_mismatch']);
    expect(await list(app, B)).toEqual([]);
    // B cannot use A's guard id, A has no prepare for B
    expect((await confirm(app, 'arm', guardA, sig('1'), B)).statusCode).toBe(404);
    // account owned by another program
    accounts.set(guardB, guardAccount({ owner: B, mint: MINT, amount: 1n }, rnd()));
    expect((await confirm(app, 'arm', guardB, sig('1'), B)).statusCode).toBe(409);
    // right program, wrong owner, wrong mint
    accounts.set(guardB, guardAccount({ owner: A, mint: MINT, amount: 1n }));
    expect((await confirm(app, 'arm', guardB, sig('1'), B)).statusCode).toBe(409);
    accounts.set(guardB, guardAccount({ owner: B, mint: rnd(), amount: 1n }));
    expect((await confirm(app, 'arm', guardB, sig('1'), B)).statusCode).toBe(409);
    expect(await list(app, B)).toEqual([]);
    // the legitimate owner still gets its row
    expect((await confirm(app, 'arm', guardA, sig('1'), A)).json().status).toBe('confirmed');
    expect((await list(app, A))).toHaveLength(1);
    // a failed transaction changes nothing
    statuses.set(sig('2'), { err: { InstructionError: [0, 'Custom'] }, confirmationStatus: 'confirmed' });
    accounts.set(guardB, guardAccount({ owner: B, mint: MINT, amount: 1n }));
    expect((await confirm(app, 'arm', guardB, sig('2'), B)).json()).toEqual({ status: 'failed', refId: guardB });
    expect(await list(app, B)).toEqual([]);
    // cancel of a guard whose account still exists leaves the row alone
    statuses.set(sig('3'), OK);
    expect((await confirm(app, 'cancel', guardA, sig('3'), A)).json().status).toBe('confirmed');
    expect((await list(app, A))[0]!.status).toBe('ARMED');
    // buy needs no refId
    statuses.set(sig('4'), OK);
    expect((await call(app, 'POST', routes.txConfirm.path, { signature: sig('4'), purpose: 'buy', cluster: 'devnet' }, B)).json()).toEqual({ status: 'confirmed', refId: null, fill: null }); // the fake RPC has no readable transaction
  });

  it('tx/confirm: RPC timeout is a 502, the account read is pinned to the confirmed slot', async () => {
    const w = rnd();
    const accounts = new Map<string, unknown>(), statuses = new Map<string, unknown>(), calls: unknown[] = [];
    const { guard } = await armed(w, accounts, statuses, OUT, sig('5'));
    const hang = mk({ rpc: fakeRpc({ statuses, accounts, hang: true }) });
    const r = await confirm(hang, 'arm', guard, sig('5'), w);
    expect([r.statusCode, ApiError.parse(r.json()).error.code]).toEqual([502, 'rpc_unavailable']);
    const ok = mk({ rpc: fakeRpc({ statuses, accounts, calls }) });
    expect((await confirm(ok, 'arm', guard, sig('5'), w)).statusCode).toBe(200);
    expect(calls.at(-1)).toMatchObject({ minContextSlot: 777n });
  });

  it('tx/confirm: arm resets a conflicting active row; the cluster must match; an executed guard is not cancelled', async () => {
    const w = rnd();
    const accounts = new Map<string, unknown>(), statuses = new Map<string, unknown>();
    const { app, guard } = await armed(w, accounts, statuses, OUT, sig('6'));
    await db.execute(sql`insert into watches (wallet, mint, pool, dex, cluster, mode, sensitivity, status) values (${w}, ${MINT}, ${POOL}, 'damm_v2', 'devnet', 'call_only', 'quiet', 'NEEDS_RESIGN')`);
    const wrong = await call(app, 'POST', routes.txConfirm.path, { signature: sig('6'), purpose: 'arm', refId: guard, cluster: 'mainnet' }, w);
    expect([wrong.statusCode, ApiError.parse(wrong.json()).error.code]).toEqual([409, 'cluster_mismatch']);
    expect((await confirm(app, 'arm', guard, sig('6'), w)).json().status).toBe('confirmed');
    const rows = await db.execute(sql`select status, mode, armed_signature, cluster from watches where wallet = ${w}`);
    expect(rows).toEqual([{ status: 'ARMED', mode: 'auto', armed_signature: sig('6'), cluster: 'devnet' }]);
    // the guard executes (program closes it), then a stray cancel confirm must not relabel it
    await db.execute(sql`insert into executions (watch_id, stage, signature, status) select id, 'A', ${sig('7')}, 'confirmed' from watches where wallet = ${w}`);
    accounts.delete(guard);
    statuses.set(sig('8'), OK);
    expect((await confirm(app, 'cancel', guard, sig('8'), w)).json().status).toBe('confirmed');
    expect((await db.execute(sql`select status from watches where wallet = ${w}`))[0]).toEqual({ status: 'ARMED' });
  });

  it('keeper rows that are not confirmed (sent, failed) neither block a cancel nor show as the executed tx', async () => {
    const w = rnd();
    const accounts = new Map<string, unknown>(), statuses = new Map<string, unknown>();
    const { app, guard } = await armed(w, accounts, statuses, OUT, sig('9'));
    expect((await confirm(app, 'arm', guard, sig('9'), w)).json().status).toBe('confirmed');
    await db.execute(sql`insert into executions (watch_id, stage, signature, status) select id, 'A', ${sig('1')}, 'failed' from watches where wallet = ${w}`);
    await db.execute(sql`insert into executions (watch_id, stage, signature, status) select id, 'B', ${sig('2')}, 'sent' from watches where wallet = ${w}`);
    // the Guard was cancelled by the owner while the earlier execute attempts never landed
    accounts.delete(guard);
    statuses.set(sig('3'), OK);
    expect((await confirm(app, 'cancel', guard, sig('3'), w)).json().status).toBe('confirmed');
    expect((await db.execute(sql`select status from watches where wallet = ${w}`))[0]).toEqual({ status: 'CANCELLED' });
    // executed with a confirmed row among them: the list shows the confirmed signature, not the failed one
    await db.execute(sql`update watches set status = 'EXECUTED' where wallet = ${w}`);
    await db.execute(sql`insert into executions (watch_id, stage, signature, status) select id, 'B', ${sig('4')}, 'confirmed' from watches where wallet = ${w}`);
    const g = routes.guards.response.parse((await call(app, 'GET', `${routes.guards.path}?cluster=devnet`, undefined, w)).json()).guards;
    expect(g.find((x) => x.id === guard)?.executedTx).toBe(sig('4'));
  });

  it('GET /v1/guards names a drill token from its drill; a token nobody knows stays null', async () => {
    const w = rnd(), drill = rnd(), other = rnd();
    for (const mint of [drill, other]) await db.execute(sql`insert into watches (wallet, mint, pool, dex, cluster, mode, sensitivity, status) values (${w}, ${mint}, ${POOL}, 'damm_v2', 'devnet', 'call_only', 'quiet', 'NEEDS_RESIGN')`);
    await db.execute(sql`insert into drills (wallet, pack_slug, status, drill_mint, result) values (${w}, 'fake-rug', 'ready', ${drill}, ${'{"symbol":"DRILL"}'}::jsonb)`);
    const g = routes.guards.response.parse((await call(mk(), 'GET', `${routes.guards.path}?cluster=devnet`, undefined, w)).json()).guards;
    expect(Object.fromEntries(g.map((x) => [x.mint, x.symbol]))).toEqual({ [drill]: 'DRILL', [other]: null });
  });

  it('GET /v1/guards reports the worker heartbeat; absent or failing is null', async () => {
    const get = async (hb?: () => Promise<string | null>) => routes.guards.response.parse((await call(mk({ heartbeat: hb }), 'GET', `${routes.guards.path}?cluster=devnet`, undefined, rnd())).json()).heartbeatAt;
    expect(await get(async () => '2026-12-12T10:00:00.000Z')).toBe('2026-12-12T10:00:00.000Z');
    expect(await get(async () => null)).toBeNull();
    expect(await get(async () => { throw new Error('redis down'); })).toBeNull();
    expect(await get()).toBeNull();
  });

  it('amount for a guard must be 1..2^63-1 before anything is encoded', async () => {
    const w = rnd();
    const app = mk({ rpc: fakeRpc({ userBalance: 5n }) });
    const prep = (amount?: string) => call(app, 'POST', routes.guardPrepare.path, { mint: MINT, cluster: 'devnet', wallet: w, params: ARM, amount }, w);
    for (const bad of ['0', ((1n << 63n)).toString(), ((1n << 64n) + 1n).toString()]) expect((await prep(bad)).statusCode).toBe(400);
    expect((await prep(((1n << 63n) - 1n).toString())).statusCode).toBe(200);
    expect((await prep()).statusCode).toBe(200); // the wallet balance (5)
  });
});
