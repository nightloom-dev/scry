import { ApiError, routes } from '@scry/shared';
import { address, getAddressEncoder, getBase64EncodedWireTransaction, getBase64Encoder, getBase64Decoder, type Address } from '@solana/kit';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import type { CgClient } from '../cg/client.js';
import { WSOL } from '../dex/damm-v2.js';
import { loadIdl } from '../guard/ix.js';
import type { Rpc } from '../rpc/client.js';
import { createTestDb } from '../testdb.js';
import { createJupiter, JupiterError, swapTxProblem, type JupiterFetch } from './jupiter.js';
import { acc, authDeps, BLOCKHASH, cgWith, decode, jwtFor, mintAcc, rnd } from './testkit.js';
import { compileV0, SYSTEM_PROGRAM, TOKEN_PROGRAM, transferSol } from './tx.js';

const WALLET = rnd(), OTHER = rnd(), MINT = rnd();
const LIFETIME = { blockhash: BLOCKHASH as never, lastValidBlockHeight: 1n };
const KEY = 'test-jupiter-key-not-real';
const b64 = (u: Uint8Array) => getBase64Decoder().decode(u);
const txOf = (payer: Address, extra: Address[] = []) => getBase64EncodedWireTransaction(compileV0(payer, LIFETIME, [transferSol(payer, rnd(), 1n), ...extra.map((x) => transferSol(x, rnd(), 1n))]));
const GOOD = txOf(address(WALLET));

// A /build answer (documented shape): the swap is a stand-in system transfer from the wallet.
type A = { pubkey: string; isSigner: boolean; isWritable: boolean };
const jix = (accounts: A[], program = SYSTEM_PROGRAM as string) => ({ programId: program, accounts, data: b64(new Uint8Array([2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0])) });
const payer = (w: string = WALLET): A => ({ pubkey: w, isSigner: true, isWritable: true });
const CB = 'ComputeBudget111111111111111111111111111111';
const cb = (tag: number, v: bigint, bytes: number) => { const d = new Uint8Array(9); d[0] = tag; new DataView(d.buffer).setBigUint64(1, v, true); return { programId: CB, accounts: [], data: b64(d.subarray(0, 1 + bytes)) }; }; // little-endian value after the tag
const price = (v: bigint) => cb(3, v, 8), limit = (v: bigint) => cb(2, v, 4);
const dest = (): A => ({ pubkey: rnd(), isSigner: false, isWritable: true });
const build = (o: Record<string, unknown> = {}) => ({
  inputMint: WSOL, outputMint: MINT, inAmount: '100000000', outAmount: '1520000000', priceImpactPct: '0.005', routePlan: [],
  computeBudgetInstructions: [price(1000n)], setupInstructions: [], swapInstruction: jix([payer(), dest()]),
  cleanupInstruction: null, otherInstructions: [], tipInstruction: null, addressesByLookupTableAddress: null, transactionVersion: 0,
  blockhashWithMetadata: { blockhash: [...getAddressEncoder().encode(BLOCKHASH)], lastValidBlockHeight: 100 }, ...o,
});
type Call = { url: string; headers: Record<string, string> };
const okFetch = (body: unknown, calls: Call[] = []): JupiterFetch => async (url, init) => {
  calls.push({ url, headers: init.headers });
  return { ok: true, status: 200, json: async () => body };
};
const mintRpc = (v: unknown = acc(mintAcc(), TOKEN_PROGRAM)) => ({ getAccountInfo: () => ({ send: async () => ({ value: v }) }) }) as unknown as Rpc;

describe('swapTxProblem (no services)', () => {
  it('accepts a v0 transaction paid and signed for by the wallet only; refuses the rest', () => {
    expect(swapTxProblem(GOOD, WALLET)).toBeNull();
    expect(swapTxProblem(txOf(address(OTHER)), WALLET)).toBe('fee payer is not the wallet');
    expect(swapTxProblem(txOf(address(WALLET), [address(OTHER)]), WALLET)).toBe('needs more than one signer');
    const t = compileV0(address(WALLET), LIFETIME, [transferSol(address(WALLET), rnd(), 1n)]);
    const signed = getBase64EncodedWireTransaction({ ...t, signatures: { [WALLET]: new Uint8Array(64).fill(7) } as never });
    expect(swapTxProblem(signed, WALLET)).toBe('already signed');
    expect(swapTxProblem('AAAA', WALLET)).toBe('transaction does not decode');
  });
  it('refuses extra bytes after the message', () => {
    const wire = new Uint8Array(getBase64Encoder().encode(GOOD));
    expect(swapTxProblem(b64(Uint8Array.from([...wire, 0])), WALLET)).toBe('trailing bytes after the message');
  });
});

describe('jupiter client (fake fetch)', () => {
  const p = { inputMint: WSOL, outputMint: MINT, amount: 100_000_000n, taker: WALLET, slippageBps: 100 };
  const failing = (status: number, body: unknown): JupiterFetch => async () => ({ ok: false, status, json: async () => body });
  it('calls GET /build (not /order) with the key in x-api-key and no router, payer or gasless parameters', async () => {
    const calls: Call[] = [];
    const r = await createJupiter({ apiKey: KEY, fetch: okFetch(build(), calls) }).build(p);
    expect(calls[0]!.headers).toEqual({ 'x-api-key': KEY });
    const u = new URL(calls[0]!.url);
    expect(u.origin + u.pathname).toBe('https://api.jup.ag/swap/v2/build');
    expect(Object.fromEntries(u.searchParams)).toEqual({ inputMint: WSOL, outputMint: MINT, amount: '100000000', taker: WALLET, slippageBps: '100' });
    expect(calls[0]!.url).not.toContain(KEY);
    expect(r).toMatchObject({ outAmount: '1520000000', priceImpactPct: 0.5 });
    expect(swapTxProblem(r.transaction, WALLET)).toBeNull();
    expect(decode(r.transaction)).toMatchObject({ version: 0, payer: WALLET, signatures: [null] });
  });
  it('compiles address lookup tables from the answer', async () => {
    const ro = rnd();
    const withAlt = build({ swapInstruction: jix([payer(), dest(), { pubkey: ro, isSigner: false, isWritable: false }]), addressesByLookupTableAddress: { [rnd()]: [ro] } });
    const r = await createJupiter({ apiKey: KEY, fetch: okFetch(withAlt) }).build(p);
    expect(swapTxProblem(r.transaction, WALLET)).toBeNull();
    expect(decode(r.transaction).ixs[1]!.accounts).not.toContain(ro); // referenced through the table, not a static key
  });
  it('maps only the documented "No routes found" to no_route; everything else is upstream, without the upstream text', async () => {
    const kind = async (f: JupiterFetch) => createJupiter({ apiKey: KEY, fetch: f }).build(p).then(() => 'ok', (e: JupiterError) => { expect(e.message).not.toContain(KEY); expect(e.message).not.toContain('secret-text'); return e.kind; });
    expect(await kind(failing(400, { error: 'No routes found' }))).toBe('no_route');
    expect(await kind(failing(400, { error: 'secret-text' }))).toBe('upstream');
    expect(await kind(failing(404, { error: 'No routes found' }))).toBe('upstream');
    expect(await kind(failing(401, {}))).toBe('upstream');
    expect(await kind(failing(429, {}))).toBe('upstream');
    expect(await kind(failing(500, {}))).toBe('upstream');
    expect(await kind(async () => { throw Object.assign(new Error(`boom ${KEY}`), { name: 'TimeoutError' }); })).toBe('upstream');
    expect(await kind(okFetch({ nope: 1 }))).toBe('upstream');
    expect(await kind(okFetch(build({ transactionVersion: 1 })))).toBe('upstream');
    expect(await kind(okFetch(build({ swapInstruction: { programId: 'x', accounts: [], data: '' } })))).toBe('upstream');
    expect(await kind(async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x'); } }))).toBe('upstream');
  });
  it('accepts only a finite decimal string as priceImpactPct', async () => {
    const run = (v: unknown) => createJupiter({ apiKey: KEY, fetch: okFetch(build({ priceImpactPct: v })) }).build(p).then((r) => r.priceImpactPct, () => 'refused');
    expect(await run('abc')).toBe('refused');
    expect(await run('1e400')).toBe('refused');
    expect(await run('')).toBe('refused');
    expect(await run(' ')).toBe('refused');
    expect(await run(0.01)).toBe('refused');
    expect(await run('0.01')).toBeCloseTo(1);
    expect(await run('-0.01')).toBeCloseTo(1); // the cost is the size of the impact, whatever the sign
  });
  it('refuses a transaction over 1232 bytes', async () => {
    const big = (n: number) => build({ swapInstruction: { ...jix([payer(), dest()]), data: b64(new Uint8Array(n).fill(1)) } });
    await expect(createJupiter({ apiKey: KEY, fetch: okFetch(big(1500)) }).build(p)).rejects.toMatchObject({ kind: 'upstream' });
    await expect(createJupiter({ apiKey: KEY, fetch: okFetch(big(600)) }).build(p)).resolves.toBeTruthy();
  });
  it('caps the priority fee: price x limit (answer limit, else 200000 per instruction), malformed ComputeBudget refused', async () => {
    const ok = (cbs: unknown[]) => createJupiter({ apiKey: KEY, fetch: okFetch(build({ computeBudgetInstructions: cbs })) }).build(p).then(() => 'ok', () => 'refused');
    expect(await ok([price(25_000_000n)])).toBe('ok'); // 1 swap instruction x 200000 = exactly 5_000_000 lamports
    expect(await ok([price(25_000_001n)])).toBe('refused');
    expect(await ok([limit(1_000_000n), price(5_000_000n)])).toBe('ok'); // the answer's own limit
    expect(await ok([limit(1_000_000n), price(5_000_001n)])).toBe('refused');
    expect(await ok([])).toBe('ok');
    expect(await ok([{ programId: CB, accounts: [], data: b64(new Uint8Array([3, 1, 2])) }])).toBe('refused'); // short price
    expect(await ok([{ programId: CB, accounts: [], data: b64(new Uint8Array([9, 0, 0, 0, 0])) }])).toBe('refused'); // unknown tag
    expect(await ok([price(1n), price(2n)])).toBe('refused'); // duplicate
  });
  it('times out a fetch that never answers', async () => {
    const hang: JupiterFetch = (_u, init) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason)));
    await expect(createJupiter({ apiKey: KEY, fetch: hang, timeoutMs: 20 }).build(p)).rejects.toMatchObject({ kind: 'upstream' });
  });
});

const DB = process.env.SCRY_TEST_DATABASE_URL;
describe.skipIf(!DB)('mainnet quote (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>;
  let db: PostgresJsDatabase;
  const apps: FastifyInstance[] = [];
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); });
  afterAll(async () => { await Promise.all(apps.map((a) => a.close())); await tdb.drop(); });

  const mk = (o: { fetch?: JupiterFetch; key?: boolean; cg?: CgClient; rpc?: Rpc } = {}) => {
    const app = buildApp({
      pingDb: async () => 1, pingRedis: async () => 1, auth: authDeps,
      trade: { db, rpc: () => o.rpc ?? mintRpc(), cg: o.cg, idl: loadIdl(), findPool: async () => null, jupiter: o.key === false ? undefined : createJupiter({ apiKey: KEY, fetch: o.fetch ?? okFetch(build()) }), rpcBudgetMs: 50, now: () => new Date('2026-12-13T10:00:00.000Z') },
    });
    apps.push(app);
    return app;
  };
  const body = (o: Record<string, unknown> = {}) => ({ mint: MINT, cluster: 'mainnet', wallet: WALLET, amount: { value: 0.1, unit: 'SOL' }, arm: null, ...o });
  const quote = async (app: FastifyInstance, payload: unknown) => app.inject({ method: 'POST', url: routes.tradeQuote.path, payload: payload as never, headers: { authorization: `Bearer ${await jwtFor(WALLET)}` } });
  const err = async (app: FastifyInstance, payload: unknown) => { const r = await quote(app, payload); expect(r.body).not.toContain(KEY); return [r.statusCode, ApiError.parse(r.json()).error.code]; };

  it('returns the quote with one unsigned v0 buy transaction and guardSupported false', async () => {
    const r = await quote(mk(), body());
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain(KEY);
    const q = routes.tradeQuote.response.parse(r.json());
    expect(q).toMatchObject({ inLamports: '100000000', outAmount: '1520000000', outDecimals: 9, quotedOutUi: 1.52, priceImpactPct: 0.5, guardSupported: false, floorPct: null, verdictLevel: null, check: 'WARN' });
    expect(q.bundle!.cluster).toBe('mainnet');
    expect(q.bundle!.transactions).toHaveLength(1);
    const t = q.bundle!.transactions[0]!;
    expect([t.purpose, t.refId]).toEqual(['buy', q.quoteId]);
    expect(decode(t.tx)).toMatchObject({ version: 0, payer: WALLET, signatures: [null] });
  });

  it('converts a USD amount with the SOL price and fills the verdict level when CoinGecko answers', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const cg = cgWith({ [WSOL]: '100', [MINT]: String((0.1 * 100) / 1.52) });
    const q = routes.tradeQuote.response.parse((await quote(mk({ fetch: okFetch(build(), calls), cg }), body({ amount: { value: 10, unit: 'USD' } }))).json());
    expect(q.inLamports).toBe('100000000');
    expect(new URL(calls[0]!.url).searchParams.get('amount')).toBe('100000000');
    expect(q).toMatchObject({ check: expect.stringMatching(/OK|WARN/), refPriceUsd: expect.any(Number) });
    expect(['CLEAN', 'CAUTION', 'DANGER', null]).toContain(q.verdictLevel);
  });

  it('BLOCK on a price far from the reference returns no transaction', async () => {
    const q = routes.tradeQuote.response.parse((await quote(mk({ cg: cgWith({ [WSOL]: '150', [MINT]: '0.0131' }) }), body())).json());
    expect(q).toMatchObject({ check: 'BLOCK', bundle: null, guardSupported: false });
    expect(q.checkReasons[0]).toMatchObject({ key: 'check.deviation' });
  });

  it('without the key the answer is 501; arm on mainnet is refused; a foreign wallet is 403', async () => {
    expect(await err(mk({ key: false }), body())).toEqual([501, 'mainnet_unsupported']);
    expect(await err(mk(), body({ arm: { floorPct: null, stageB: true, sensitivity: 'normal' } }))).toEqual([501, 'mainnet_unsupported']);
    expect(await err(mk(), body({ wallet: OTHER }))).toEqual([403, 'wallet_mismatch']);
  });

  it('a Jupiter error, a timeout, a malformed answer and a missing route give a clean error and no transaction', async () => {
    const st = (status: number, error = KEY): JupiterFetch => async () => ({ ok: false, status, json: async () => ({ error }) });
    expect(await err(mk({ fetch: st(500) }), body())).toEqual([502, 'swap_unavailable']);
    expect(await err(mk({ fetch: st(401) }), body())).toEqual([502, 'swap_unavailable']);
    expect(await err(mk({ fetch: st(400) }), body())).toEqual([502, 'swap_unavailable']);
    expect(await err(mk({ fetch: st(400, 'No routes found') }), body())).toEqual([404, 'pool_not_found']);
    expect(await err(mk({ fetch: async (_u, i) => { throw i.signal.reason ?? new Error('t'); } }), body())).toEqual([502, 'swap_unavailable']);
    expect(await err(mk({ fetch: okFetch({ hello: 'world' }) }), body())).toEqual([502, 'swap_unavailable']);
    expect(await err(mk({ fetch: okFetch(build({ outputMint: rnd() })) }), body())).toEqual([502, 'swap_unavailable']);
  });

  it('refuses a swap that needs another signer (a market maker) with no bundle; the fee payer is always the wallet', async () => {
    const mm = build({ swapInstruction: jix([payer(), payer(OTHER), dest()]) });
    expect(await err(mk({ fetch: okFetch(mm) }), body())).toEqual([502, 'swap_unavailable']);
    // an instruction that names the wallet as payer of a foreign account never moves the fee payer
    const r = routes.tradeQuote.response.parse((await quote(mk(), body())).json());
    expect(decode(r.bundle!.transactions[0]!.tx).payer).toBe(WALLET);
  });

  it('a mint account that is not a token mint (wrong owner, too short, missing) is a clean 409, never a 500', async () => {
    expect(await err(mk({ rpc: mintRpc(acc(mintAcc(), SYSTEM_PROGRAM)) }), body())).toEqual([409, 'pool_unsupported']);
    expect(await err(mk({ rpc: mintRpc(acc(new Uint8Array(10), TOKEN_PROGRAM)) }), body())).toEqual([409, 'pool_unsupported']);
    expect(await err(mk({ rpc: mintRpc(null) }), body())).toEqual([409, 'pool_unsupported']);
  });
});
