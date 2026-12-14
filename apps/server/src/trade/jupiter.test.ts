import { ApiError, routes } from '@scry/shared';
import { address, getAddressEncoder, getCompiledTransactionMessageDecoder, getTransactionDecoder, getBase64EncodedWireTransaction, getBase64Encoder, getBase64Decoder, type Address } from '@solana/kit';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../api/app.js';
import { CgClient, CreditGovernor, type CgCache, type CgFetch } from '../cg/client.js';
import { writeLpFlag, type LpFlag } from '../xray/lpflag.js';
import { fake as xfake, infoDoc, marketDoc } from '../xray/testkit.js';
import { WSOL } from '../dex/damm-v2.js';
import { loadIdl } from '../guard/ix.js';
import { hasMainnetRpc, type Rpc } from '../rpc/client.js';
import { createTestDb } from '../testdb.js';
import { Redis } from 'ioredis';
import { tradeRoutes } from './routes.js';
import { sha256 } from '../auth/delete-me.js';
import { ADDRESS_LOOKUP_TABLE_PROGRAM, FEE_SLACK_LAMPORTS, NETWORK_FEE_LAMPORTS, MAX_WRITABLE, simulateSwap } from './swapsim.js';
import { MAX_PRIORITY_FEE_LAMPORTS } from './jupiter.js';
import { createJupiter, JupiterError, priorityFeeLamports, swapTxProblem, type JupiterFetch } from './jupiter.js';
import { acc, authDeps, BLOCKHASH, cgWith, decode, jwtFor, mintAcc, rnd } from './testkit.js';
import { ata, compileV0, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, transferSol } from './tx.js';

const WALLET = rnd(), OTHER = rnd(), MINT = rnd(), OTHER_TOK = rnd(), WSOL_ACC = rnd(), NEW_TOK = rnd(), STRANGER = rnd();
const ATA1 = await ata(address(WALLET), address(MINT), TOKEN_PROGRAM), ATA22 = await ata(address(WALLET), address(MINT), TOKEN_2022_PROGRAM);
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
  inputMint: WSOL, outputMint: MINT, inAmount: '100000000', outAmount: '1520000000', otherAmountThreshold: '1504800000', slippageBps: 100, priceImpactPct: '0.005', routePlan: [],
  computeBudgetInstructions: [price(1000n)], setupInstructions: [], swapInstruction: jix([payer(), ...[ATA1, ATA22, OTHER_TOK, WSOL_ACC, NEW_TOK].map((pubkey) => ({ pubkey, isSigner: false, isWritable: true }))]),
  cleanupInstruction: null, otherInstructions: [], tipInstruction: null, addressesByLookupTableAddress: null, transactionVersion: 0,
  blockhashWithMetadata: { blockhash: [...getAddressEncoder().encode(BLOCKHASH)], lastValidBlockHeight: 100 }, ...o,
});
type Call = { url: string; headers: Record<string, string> };
const okFetch = (body: unknown, calls: Call[] = []): JupiterFetch => async (url, init) => {
  calls.push({ url, headers: init.headers });
  return { ok: true, status: 200, json: async () => body };
};
const sent = <T>(v: T) => ({ send: async () => v });
const IN = 100_000_000n, MIN_OUT = 1_504_800_000n, PRIO = 1000n * 200_000n / 1_000_000n; // the fixture: 1 swap instruction x 200000 units at 1000 micro-lamports
const W0 = 10_000_000_000n, RENT = 2_039_280n;
const ALLOWED = IN + NETWORK_FEE_LAMPORTS + PRIO; // most SOL the wallet and its token accounts may lose together
const rawAcc = (lamports: bigint, owner: string, data = new Uint8Array(0)) => ({ ...acc(data, owner as Address), lamports });
/** A token account by the SPL layout: mint 0, owner 32, amount 64, delegate option 72, state 108, close authority option 129. */
const tokAcc = (t: { mint: string; owner?: string; amount: bigint; delegate?: string; delegated?: bigint; close?: string }, lamports = RENT, program: string = TOKEN_PROGRAM) => {
  const d = new Uint8Array(165), put = (at: number, a: string) => d.set(getAddressEncoder().encode(address(a)), at);
  put(0, t.mint); put(32, t.owner ?? WALLET); new DataView(d.buffer).setBigUint64(64, t.amount, true);
  if (t.delegate) { d[72] = 1; put(76, t.delegate); new DataView(d.buffer).setBigUint64(121, t.delegated ?? 0n, true); }
  d[108] = 1;
  if (t.close) { d[129] = 1; put(133, t.close); }
  return rawAcc(lamports, program, d);
};
type World = { pre: Map<string, unknown>; post: Map<string, unknown> };
type Sim = { err?: unknown; units?: bigint | null; spent?: bigint; got?: bigint | null; program?: Address; walletPost?: null; malformed?: boolean; fee?: bigint | null; preSlot?: bigint | null; simSlot?: bigint | null; retrySlot?: bigint; mut?: (w: World) => void };
/**
 * A fake mainnet RPC: the mint account, getMultipleAccounts (state before) and simulateTransaction (state after) answer from a world of
 * accounts by address, so a hostile case is a post-state; `calls` records what was asked. Default: the wallet spends `spent` (all of it into
 * the swap) and pays the rent of its new output token account, which then holds `got` tokens.
 */
const mintRpc = (v: unknown = acc(mintAcc(), TOKEN_PROGRAM), o: Sim & { pre?: bigint | null; hang?: boolean; calls?: { m: string; args: unknown[] }[] } = {}) => {
  const program = o.program ?? TOKEN_PROGRAM, outAta = program === TOKEN_2022_PROGRAM ? ATA22 : ATA1;
  const w: World = { pre: new Map(), post: new Map() };
  w.pre.set(WALLET, rawAcc(W0, SYSTEM_PROGRAM));
  if (o.pre != null) w.pre.set(outAta, tokAcc({ mint: MINT, amount: o.pre }, RENT, program));
  w.post.set(WALLET, o.walletPost === null ? null : rawAcc(W0 - (o.spent ?? IN) - (o.pre == null ? RENT : 0n), SYSTEM_PROGRAM));
  if (o.got !== null) w.post.set(outAta, tokAcc({ mint: MINT, amount: o.got ?? MIN_OUT }, RENT, program));
  o.mut?.(w);
  const rec = (m: string, ...args: unknown[]) => o.calls?.push({ m, args });
  const read = (m: Map<string, unknown>, addrs: string[]) => addrs.map((a) => m.get(a) ?? null);
  return {
    getAccountInfo: () => ({ send: async () => ({ value: v }) }),
    getMultipleAccounts: (addrs: string[], ...a: unknown[]) => (rec('getMultipleAccounts', addrs, ...a), o.hang ? { send: () => new Promise(() => {}) } : sent({ context: o.preSlot === null ? undefined : { slot: o.preSlot ?? 100n }, value: read(w.pre, addrs) })),
    simulateTransaction: (tx: string, cfg: { minContextSlot?: bigint; accounts: { addresses: string[] } }) => (rec('simulateTransaction', tx, cfg), sent({ context: o.simSlot === null ? undefined : { slot: cfg.minContextSlot !== undefined && o.retrySlot !== undefined ? o.retrySlot : o.simSlot ?? 100n }, value: o.malformed ? null : {
      err: o.err ?? null, ...(o.fee === undefined ? {} : { fee: o.fee }), unitsConsumed: o.units === undefined ? 150_000n : o.units, accounts: read(w.post, cfg.accounts.addresses),
    } })),
  } as unknown as Rpc;
};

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

// A CoinGecko client on a counting fake; `cache` makes the client's own cache real (a Map), `spent` pushes the governor over its budget
const countingCg = (o: { spent?: number; cache?: boolean; prices?: Record<string, string> } = {}) => {
  const urls: string[] = [];
  const store = new Map<string, string>();
  const fetch: CgFetch = async (url) => {
    urls.push(url);
    return { status: 200, headers: { get: () => null }, json: async () => ({ data: { attributes: { token_prices: o.prices ?? { [WSOL]: '100', [MINT]: '65.78947368' } } } }) };
  };
  const governor = new CreditGovernor(1000);
  if (o.spent) governor.charge(1, o.spent);
  const cache = o.cache ? { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: string) => { store.set(k, v); } } : { get: async () => null, set: async () => {} };
  return { urls, governor, cg: new CgClient({ apiKey: 'k', cache, governor, fetch, sleep: async () => {} }) };
};

const DB = process.env.SCRY_TEST_DATABASE_URL;
describe.skipIf(!DB)('mainnet quote (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>;
  let db: PostgresJsDatabase;
  const apps: FastifyInstance[] = [];
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); });
  afterAll(async () => { await Promise.all(apps.map((a) => a.close())); await tdb.drop(); });

  const mk = (o: { fetch?: JupiterFetch; key?: boolean; cg?: CgClient; rpc?: Rpc; noRpc?: boolean; logs?: string[] } = {}) => {
    const app = buildApp({
      pingDb: async () => 1, pingRedis: async () => 1, auth: authDeps,
      trade: { db, rpc: () => o.rpc ?? mintRpc(), cg: o.cg, idl: loadIdl(), findPool: async () => null, jupiter: o.key === false ? undefined : createJupiter({ apiKey: KEY, fetch: o.fetch ?? okFetch(build()) }), mainnetRpc: !o.noRpc, rpcBudgetMs: 50, now: () => new Date('2026-12-13T10:00:00.000Z') },
    }, o.logs ? { logger: { level: 'trace', stream: { write: (m: string) => { o.logs!.push(m); } } } } : {});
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

  it('governor exhausted with a WARM cache: the answer is the base one (BLOCK, no transaction), no upstream call', async () => {
    const c = countingCg({ cache: true, prices: { [WSOL]: '150', [MINT]: '0.0131' } });
    const app = mk({ cg: c.cg });
    const warm = routes.tradeQuote.response.parse((await quote(app, body())).json());
    expect(warm).toMatchObject({ check: 'BLOCK', bundle: null });
    await new Promise((res) => setTimeout(res, 20)); // the cache write is not awaited by the client
    const calls = c.urls.length;
    c.governor.charge(1, 1000);
    expect(c.governor.level()).toBe('exhausted');
    const q = routes.tradeQuote.response.parse((await quote(app, body())).json());
    expect(q).toMatchObject({ check: 'BLOCK', bundle: null, refPriceUsd: warm.refPriceUsd, verdictLevel: warm.verdictLevel });
    expect(q.checkReasons).toEqual(warm.checkReasons);
    expect(q.refPriceUsd).not.toBeNull();
    expect(c.urls.length).toBe(calls);
  });
  it('governor exhausted with a cold cache: no CoinGecko call at all; no reference price (SOL amount), a USD amount answers 503 price_unavailable', async () => {
    const c = countingCg({ spent: 1000 });
    expect(c.governor.level()).toBe('exhausted');
    const app = mk({ cg: c.cg });
    const r = await quote(app, body());
    expect(r.statusCode).toBe(200);
    expect(routes.tradeQuote.response.parse(r.json())).toMatchObject({ refPriceUsd: null, verdictLevel: null, expectedOutUi: null, deviationBps: null, lossUsd: null });
    expect(await err(app, body({ amount: { value: 10, unit: 'USD' } }))).toEqual([503, 'price_unavailable']);
    expect(c.urls).toEqual([]);
  });
  it('governor not exhausted: the same cold quote does ask CoinGecko (the check above is not vacuous)', async () => {
    const c = countingCg({ spent: 100 });
    expect((await quote(mk({ cg: c.cg }), body())).statusCode).toBe(200);
    expect(c.urls.length).toBeGreaterThan(0);
  });
  it('a repeated quote of one mint inside the cache window makes no second reference-price call (client cache, 10 s)', async () => {
    const c = countingCg({ cache: true });
    const app = mk({ cg: c.cg });
    const prices = () => c.urls.filter((u) => u.includes('/token_price/')).length;
    expect((await quote(app, body())).statusCode).toBe(200);
    await new Promise((res) => setTimeout(res, 20));
    const first = prices();
    expect(first).toBe(1);
    expect((await quote(app, body())).statusCode).toBe(200);
    expect(prices()).toBe(first);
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

  // ---- simulation of the transaction before it is handed over (scry-9t0.72)
  const shape = (b64tx: string) => {
    const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(b64tx)));
    const m = getCompiledTransactionMessageDecoder().decode(tx.messageBytes) as { header: { numSignerAccounts: number; numReadonlySignerAccounts: number; numReadonlyNonSignerAccounts: number }; staticAccounts: string[]; lifetimeToken: string; addressTableLookups?: unknown; instructions: { programAddressIndex: number; accountIndices?: number[]; data?: Uint8Array }[] };
    const { numSignerAccounts: sg, numReadonlySignerAccounts: rs, numReadonlyNonSignerAccounts: rn } = m.header, n = m.staticAccounts.length;
    const role = (i: number) => (i >= n ? `table:${i}` : `${i < sg ? 'signer' : 'plain'}-${i < sg ? i < sg - rs : i < n - rn ? 'w' : 'r'}-${m.staticAccounts[i]}`);
    return {
      rest: { header: m.header, staticAccounts: m.staticAccounts, lifetimeToken: m.lifetimeToken, lookups: m.addressTableLookups ?? [], signatures: Object.values(tx.signatures) },
      ixs: m.instructions.map((i) => ({ program: m.staticAccounts[i.programAddressIndex]!, accounts: (i.accountIndices ?? []).map(role), data: i.data ?? new Uint8Array() })),
    };
  };
  const limitOf = (b64tx: string) => decode(b64tx).ixs.filter((i) => i.program === CB).map((i) => i.data).filter((d) => d[0] === 2).map((d) => new DataView(d.buffer, d.byteOffset).getUint32(1, true));
  const bought = async (app: FastifyInstance, payload: unknown = body()) => { const r = await quote(app, payload); expect(r.statusCode).toBe(200); return routes.tradeQuote.response.parse(r.json()).bundle!.transactions[0]!.tx; };

  it('a clean swap passes; the bundle holds the simulated transaction plus one limit instruction of consumed x 1.2, and two RPC calls were made', async () => {
    const calls: { m: string; args: unknown[] }[] = [];
    const t = await bought(mk({ rpc: mintRpc(undefined, { calls, units: 150_000n }) }));
    expect(limitOf(t)).toEqual([180_000]);
    const ixs = decode(t).ixs;
    expect(ixs).toHaveLength(3); // limit, price, swap
    expect(ixs.map((i) => i.program)).toEqual([CB, CB, SYSTEM_PROGRAM]);
    expect(calls.map((c) => c.m).sort()).toEqual(['getMultipleAccounts', 'simulateTransaction']);
    const sim = calls.find((c) => c.m === 'simulateTransaction')!.args;
    expect(sim[1]).toMatchObject({ sigVerify: false, replaceRecentBlockhash: true });
    const addrs = (sim[1] as { accounts: { addresses: string[] } }).accounts.addresses; // the wallet first, then every writable account of the message
    expect(addrs[0]).toBe(WALLET);
    expect([...addrs].sort()).toEqual([WALLET, ATA1, ATA22, OTHER_TOK, WSOL_ACC, NEW_TOK].sort());
    // the simulated transaction is the unmodified one (price, swap); the handed-over one is it plus the single limit instruction
    const [simmed, final] = [decode(sim[0] as string), decode(t)];
    expect(simmed.ixs.map((i) => i.program)).toEqual([CB, SYSTEM_PROGRAM]);
    expect(final).toMatchObject({ version: simmed.version, payer: simmed.payer, signatures: simmed.signatures });
    expect(final.ixs.filter((i) => !(i.program === CB && i.data[0] === 2))).toEqual(simmed.ixs);
    expect(final.ixs.filter((i) => i.program === CB && i.data[0] === 2)).toHaveLength(1);
    // everything but the limit instruction, with the blockhash, the header (account roles), the keys and the lookups
    const [fs, ss] = [shape(t), shape(sim[0] as string)];
    expect(fs.rest).toEqual(ss.rest);
    expect(fs.ixs.filter((i) => !(i.program === CB && i.data[0] === 2))).toEqual(ss.ixs);
    expect(fs.ixs).toHaveLength(ss.ixs.length + 1);
  });

  it('feeUsd on mainnet: network fee + priority fee at the simulated limit, in USD at the SOL price; null without a price', async () => {
    const cg = cgWith({ [WSOL]: '100', [MINT]: String((0.1 * 100) / 1.52) });
    // limit = 150000 x 1.2 = 180000 units at 1000 micro-lamports = 180 lamports; + 5000 network = 5180 lamports (no route fee: /build states none)
    const q = routes.tradeQuote.response.parse((await quote(mk({ cg, rpc: mintRpc(undefined, { units: 150_000n }) }), body())).json());
    expect(q.feeUsd).toBeCloseTo((5180 / 1e9) * 100, 12);
    const noPrice = routes.tradeQuote.response.parse((await quote(mk(), body())).json());
    expect(noPrice.bundle).not.toBeNull();
    expect(noPrice.feeUsd).toBeNull();
    // an answer with its own limit: the priority fee uses it, not the simulation
    const own = build({ computeBudgetInstructions: [price(1000n), limit(100_000n)] });
    const q2 = routes.tradeQuote.response.parse((await quote(mk({ cg, fetch: okFetch(own), rpc: mintRpc(undefined, { units: 150_000n }) }), body())).json());
    expect(q2.feeUsd).toBeCloseTo((5100 / 1e9) * 100, 12);
    // a tip that is a plain System transfer is added (here 7000 lamports); one that cannot be read is left out
    const tipIx = (data: Uint8Array) => ({ programId: SYSTEM_PROGRAM as string, accounts: [payer(), dest()], data: b64(data) });
    const transfer = new Uint8Array(12); transfer[0] = 2; new DataView(transfer.buffer).setBigUint64(4, 7000n, true);
    const q3 = routes.tradeQuote.response.parse((await quote(mk({ cg, fetch: okFetch(build({ tipInstruction: tipIx(transfer) })), rpc: mintRpc(undefined, { units: 150_000n }) }), body())).json());
    expect(q3.feeUsd).toBeCloseTo((12_180 / 1e9) * 100, 12);
    const q4 = routes.tradeQuote.response.parse((await quote(mk({ cg, fetch: okFetch(build({ tipInstruction: tipIx(new Uint8Array([9, 9])) })), rpc: mintRpc(undefined, { units: 150_000n }) }), body())).json());
    expect(q4.feeUsd).toBeCloseTo((5180 / 1e9) * 100, 12);
  });

  it('refuses a simulation error, with no bundle and nothing of the upstream in the answer or the log', async () => {
    const logs: string[] = [];
    const rpcUrlish = 'https://mainnet.helius-rpc.com/?api-key=SECRET-RPC-KEY';
    const rpc = mintRpc(undefined, { err: { InstructionError: [1, { Custom: 6001 }], note: rpcUrlish } });
    expect(await err(mk({ rpc, logs }), body())).toEqual([502, 'swap_unavailable']);
    const down = { ...rpc, simulateTransaction: () => ({ send: async () => { throw Object.assign(new Error(`fetch ${rpcUrlish} failed`), { name: 'SolanaError' }); } }) } as unknown as Rpc;
    expect(await err(mk({ rpc: down, logs }), body())).toEqual([502, 'swap_unavailable']);
    expect(await err(mk({ rpc: mintRpc(undefined, { units: null }), logs }), body())).toEqual([502, 'swap_unavailable']);
    const all = logs.join('');
    expect(all).toContain('jupiter transaction refused');
    for (const secret of [KEY, 'SECRET-RPC-KEY', 'helius', 'api-key', 'InstructionError']) expect(all).not.toContain(secret); // the error's field name, not its number: digits also occur in log timestamps
  });

  it('SOL spent: one lamport over the allowance is refused, exactly the allowance passes', async () => {
    expect(await err(mk({ rpc: mintRpc(undefined, { spent: ALLOWED + 1n }) }), body())).toEqual([502, 'swap_unavailable']);
    expect((await quote(mk({ rpc: mintRpc(undefined, { spent: ALLOWED }) }), body())).statusCode).toBe(200);
    expect(await err(mk({ rpc: mintRpc(undefined, { walletPost: null }) }), body())).toEqual([502, 'swap_unavailable']);
  });

  it('tokens received: one atom under the minimum is refused, exactly the minimum passes; the balance before counts', async () => {
    expect(await err(mk({ rpc: mintRpc(undefined, { got: MIN_OUT - 1n }) }), body())).toEqual([502, 'swap_unavailable']);
    expect((await quote(mk({ rpc: mintRpc(undefined, { got: MIN_OUT }) }), body())).statusCode).toBe(200);
    expect(await err(mk({ rpc: mintRpc(undefined, { pre: 500n, got: 500n + MIN_OUT - 1n }) }), body())).toEqual([502, 'swap_unavailable']);
    expect((await quote(mk({ rpc: mintRpc(undefined, { pre: 500n, got: 500n + MIN_OUT }) }), body())).statusCode).toBe(200);
    expect(await err(mk({ rpc: mintRpc(undefined, { got: null }) }), body())).toEqual([502, 'swap_unavailable']);
  });

  it('a Token-2022 mint reads the Token-2022 associated account', async () => {
    const calls: { m: string; args: unknown[] }[] = [];
    const rpc = mintRpc(acc(mintAcc(), TOKEN_2022_PROGRAM), { calls, program: TOKEN_2022_PROGRAM });
    await bought(mk({ rpc }));
    const want = await ata(address(WALLET), address(MINT), TOKEN_2022_PROGRAM);
    expect(want).not.toBe(await ata(address(WALLET), address(MINT), TOKEN_PROGRAM));
    expect(calls.find((c) => c.m === 'getMultipleAccounts')!.args[0]).toContain(want);
    expect((calls.find((c) => c.m === 'simulateTransaction')!.args[1] as { accounts: { addresses: string[] } }).accounts.addresses).toContain(want);
    // an output account owned by the wrong token program is refused
    expect(await err(mk({ rpc: mintRpc(acc(mintAcc(), TOKEN_2022_PROGRAM), { program: TOKEN_PROGRAM }) }), body())).toEqual([502, 'swap_unavailable']);
  });

  it('an answer with its own limit instruction keeps it and gets no second one', async () => {
    const own = build({ computeBudgetInstructions: [limit(300_000n), price(1000n)] });
    const t = await bought(mk({ fetch: okFetch(own), rpc: mintRpc(undefined, { units: 150_000n }) }));
    expect(limitOf(t)).toEqual([300_000]);
    expect(decode(t).ixs).toHaveLength(3);
  });

  it('the priority fee cap uses the real limit: passes at the default limit, refused when consumed x 1.2 raises it', async () => {
    const fetch = okFetch(build({ computeBudgetInstructions: [price(25_000_000n)] })); // 5_000_000 lamports at the default 200000 units: exactly the cap
    expect(limitOf(await bought(mk({ fetch, rpc: mintRpc(undefined, { units: 166_666n }) })))).toEqual([200_000]);
    expect(await err(mk({ fetch, rpc: mintRpc(undefined, { units: 166_667n }) }), body())).toEqual([502, 'swap_unavailable']); // 200_001 units = 5_000_025 lamports
  });

  it('the limit is never above 1 400 000', async () => {
    const t = await bought(mk({ rpc: mintRpc(undefined, { units: 1_390_000n }) }));
    expect(limitOf(t)).toEqual([1_400_000]);
  });

  it('an RPC that times out or answers with nonsense gives 502, not a transaction; no RPC configured gives 501', async () => {
    expect(await err(mk({ rpc: mintRpc(undefined, { hang: true }) }), body())).toEqual([502, 'swap_unavailable']);
    expect(await err(mk({ rpc: mintRpc(undefined, { malformed: true }) }), body())).toEqual([502, 'swap_unavailable']);
    expect(await err(mk({ noRpc: true }), body())).toEqual([501, 'mainnet_unsupported']);
  });

  it('the minimum out must be the requested slippage under outAmount: 0, one under the floor, above outAmount and another slippage are refused', async () => {
    const run = (o: Record<string, unknown>) => err(mk({ fetch: okFetch(build(o)) }), body());
    expect(await run({ otherAmountThreshold: '0' })).toEqual([502, 'swap_unavailable']);
    expect(await run({ otherAmountThreshold: '1504799999' })).toEqual([502, 'swap_unavailable']); // floor = 1520000000 x 9900 / 10000 = 1504800000
    expect(await run({ otherAmountThreshold: '1520000001' })).toEqual([502, 'swap_unavailable']);
    expect(await run({ slippageBps: 50, otherAmountThreshold: '1512400000' })).toEqual([502, 'swap_unavailable']);
    expect((await quote(mk({ fetch: okFetch(build({ otherAmountThreshold: '1504800000' })) }), body())).statusCode).toBe(200);
    expect((await quote(mk({ fetch: okFetch(build({ otherAmountThreshold: '1520000000' })), rpc: mintRpc(undefined, { got: 1_520_000_000n }) }), body())).statusCode).toBe(200); // the floor is the answer's, the simulation must meet it
  });

  it('refuses the output account re-owned, a delegate or a close authority set on it, and the wallet assigned to another program', async () => {
    const bad = (mut: (w: World) => void) => err(mk({ rpc: mintRpc(undefined, { mut }) }), body());
    expect(await bad((w) => w.post.set(ATA1, tokAcc({ mint: MINT, amount: MIN_OUT, owner: STRANGER })))).toEqual([502, 'swap_unavailable']);
    expect(await bad((w) => w.post.set(ATA1, tokAcc({ mint: MINT, amount: MIN_OUT, delegate: STRANGER })))).toEqual([502, 'swap_unavailable']);
    expect(await bad((w) => w.post.set(ATA1, tokAcc({ mint: MINT, amount: MIN_OUT, close: STRANGER })))).toEqual([502, 'swap_unavailable']);
    expect(await bad((w) => w.post.set(WALLET, rawAcc(W0 - IN - RENT, STRANGER)))).toEqual([502, 'swap_unavailable']);
    expect(await bad((w) => w.post.set(WALLET, rawAcc(W0 - IN - RENT, SYSTEM_PROGRAM, new Uint8Array(1))))).toEqual([502, 'swap_unavailable']);
    expect(await bad((w) => w.post.set(ATA1, tokAcc({ mint: rnd(), amount: MIN_OUT })))).toEqual([502, 'swap_unavailable']); // not the output mint
  });

  it('refuses another token account of the wallet losing tokens, a delegate on it or a wSOL account taken over; a delegate that was there before is fine', async () => {
    const X = rnd();
    const tok = (amount: bigint, extra: { delegate?: string; owner?: string } = {}) => tokAcc({ mint: X, amount, ...extra });
    const withPre = (post: unknown, pre: unknown = tok(1000n)) => err(mk({ rpc: mintRpc(undefined, { mut: (w) => { w.pre.set(OTHER_TOK, pre); w.post.set(OTHER_TOK, post); } }) }), body());
    expect(await withPre(tok(999n))).toEqual([502, 'swap_unavailable']);
    expect(await withPre(null)).toEqual([502, 'swap_unavailable']); // closed with tokens in it
    expect(await withPre(tok(1000n, { delegate: STRANGER }))).toEqual([502, 'swap_unavailable']);
    expect(await withPre(tok(1000n, { owner: STRANGER }))).toEqual([502, 'swap_unavailable']);
    const wsol = (owner?: string) => tokAcc({ mint: WSOL, amount: 5_000_000n, owner }, 7_000_000n);
    const w2 = (post: unknown) => err(mk({ rpc: mintRpc(undefined, { mut: (w) => { w.pre.set(WSOL_ACC, wsol()); w.post.set(WSOL_ACC, post); } }) }), body());
    expect(await w2(wsol(STRANGER))).toEqual([502, 'swap_unavailable']); // its lamports are lost to the wallet and it is re-owned
    expect((await quote(mk({ rpc: mintRpc(undefined, { mut: (w) => { w.pre.set(OTHER_TOK, tok(1000n, { delegate: STRANGER })); w.post.set(OTHER_TOK, tok(1000n, { delegate: STRANGER })); } }) }), body())).statusCode).toBe(200);
    expect((await quote(mk({ rpc: mintRpc(undefined, { mut: (w) => { w.pre.set(OTHER_TOK, tok(1000n)); w.post.set(OTHER_TOK, tok(2000n)); } }) }), body())).statusCode).toBe(200);
  });

  it('a wrapped SOL account of the wallet that is closed by the swap, its lamports back to the wallet, passes; lamports kept by nobody do not', async () => {
    const mut = (back: bigint) => (w: World) => { w.pre.set(WSOL_ACC, tokAcc({ mint: WSOL, amount: 2_960_720n }, 3_000_000n)); w.post.set(WSOL_ACC, null); w.post.set(WALLET, rawAcc(W0 - IN - RENT + back, SYSTEM_PROGRAM)); };
    expect((await quote(mk({ rpc: mintRpc(undefined, { mut: mut(3_000_000n) }) }), body())).statusCode).toBe(200);
    expect(await err(mk({ rpc: mintRpc(undefined, { mut: mut(0n) }) }), body())).toEqual([502, 'swap_unavailable']);
  });

  it('refuses a writable list over 100 accounts (lookup-table entries count)', async () => {
    const table = rnd(), many = Array.from({ length: MAX_WRITABLE + 1 }, () => rnd());
    const big = build({ swapInstruction: jix([payer(), ...many.map((pubkey) => ({ pubkey, isSigner: false, isWritable: true }))]), addressesByLookupTableAddress: { [table]: many } });
    expect(await err(mk({ fetch: okFetch(big) }), body())).toEqual([502, 'swap_unavailable']);
  });

  // ---- lookup tables are read from the chain; lamports parked in token accounts are the wallet's only up to what the rule allows
  const tableAcc = (addrs: string[], owner: string = ADDRESS_LOOKUP_TABLE_PROGRAM) => {
    const d = new Uint8Array(56 + 32 * addrs.length);
    addrs.forEach((a, i) => d.set(getAddressEncoder().encode(address(a)), 56 + 32 * i));
    return rawAcc(1n, owner, d);
  };
  /** An answer whose swap writes X and reads Y through the lookup table T (the answer's claim: [X, Y]). */
  const viaTable = (T: string, X: string, Y: string) => build({
    swapInstruction: jix([payer(), ...[ATA1, ATA22].map((pubkey) => ({ pubkey, isSigner: false, isWritable: true })), { pubkey: X, isSigner: false, isWritable: true }, { pubkey: Y, isSigner: false, isWritable: false }]),
    addressesByLookupTableAddress: { [T]: [X, Y] },
  });
  const withTable = (T: string, chain: unknown, mut: (w: World) => void = () => {}) => mintRpc(undefined, { mut: (w) => { w.pre.set(T, chain); mut(w); } });

  it('lookup tables are checked against the chain: an honest table passes; a table that holds another address at a used index is refused', async () => {
    const [T, X, Y] = [rnd(), rnd(), rnd()];
    const calls: { m: string; args: unknown[] }[] = [];
    const rpc = mintRpc(undefined, { calls, mut: (w) => w.pre.set(T, tableAcc([X, Y])) });
    expect((await quote(mk({ fetch: okFetch(viaTable(T, X, Y)), rpc }), body())).statusCode).toBe(200);
    expect((calls.find((c) => c.m === 'getMultipleAccounts')!.args[0] as string[]).at(-1)).toBe(T); // the table is read in the same call as the state before
    expect(calls.filter((c) => c.m !== 'getAccountInfo')).toHaveLength(2);
    // the chain holds the wallet's other token account V where the answer claims X: the server would check X while the chain moves V
    const V = OTHER_TOK, lie = (chain: string[]) => err(mk({ fetch: okFetch(viaTable(T, X, Y)), rpc: withTable(T, tableAcc(chain)) }), body());
    expect(await lie([V, Y])).toEqual([502, 'swap_unavailable']);
    expect(await lie([X, V])).toEqual([502, 'swap_unavailable']); // a read-only entry counts too
  });

  it('a lookup table that is missing, owned by another program, malformed, or too short for a used index is refused', async () => {
    const [T, X, Y] = [rnd(), rnd(), rnd()];
    const run = (chain: unknown) => err(mk({ fetch: okFetch(viaTable(T, X, Y)), rpc: withTable(T, chain) }), body());
    expect(await run(null)).toEqual([502, 'swap_unavailable']);
    expect(await run(tableAcc([X, Y], SYSTEM_PROGRAM))).toEqual([502, 'swap_unavailable']);
    expect(await run(tableAcc([X]))).toEqual([502, 'swap_unavailable']); // index 1 is past the end
    expect(await run({ ...tableAcc([X, Y]), data: [b64(new Uint8Array(60)), 'base64'] })).toEqual([502, 'swap_unavailable']);
  });

  it('lamports moved into a new token account of a stranger mint are lost (refused); a new output account with exactly its rent passes, one lamport over the allowance does not', async () => {
    const lost = (extra: bigint) => (w: World) => { w.post.set(NEW_TOK, tokAcc({ mint: STRANGER, amount: 1n }, extra)); w.post.set(WALLET, rawAcc(W0 - IN - RENT - extra, SYSTEM_PROGRAM)); };
    expect(await err(mk({ rpc: mintRpc(undefined, { mut: lost(2_000_000_000n) }) }), body())).toEqual([502, 'swap_unavailable']);
    const fees = NETWORK_FEE_LAMPORTS + PRIO;
    const intoOut = (extra: bigint) => (w: World) => { w.post.set(ATA1, tokAcc({ mint: MINT, amount: MIN_OUT }, RENT + extra)); w.post.set(WALLET, rawAcc(W0 - IN - RENT - extra, SYSTEM_PROGRAM)); };
    expect((await quote(mk({ rpc: mintRpc(undefined, {}) }), body())).statusCode).toBe(200); // exactly the rent
    expect((await quote(mk({ rpc: mintRpc(undefined, { mut: intoOut(fees) }) }), body())).statusCode).toBe(200); // the surplus is lost, but within the fees' allowance
    expect(await err(mk({ rpc: mintRpc(undefined, { mut: intoOut(fees + 1n) }) }), body())).toEqual([502, 'swap_unavailable']);
  });

  it('an existing token account that gains lamports does not raise the wallet-side sum', async () => {
    const fees = NETWORK_FEE_LAMPORTS + PRIO;
    const run = (gain: bigint, paid: bigint) => mintRpc(undefined, { mut: (w) => {
      w.pre.set(OTHER_TOK, tokAcc({ mint: STRANGER, amount: 5n })); w.post.set(OTHER_TOK, tokAcc({ mint: STRANGER, amount: 5n }, RENT + gain));
      w.post.set(WALLET, rawAcc(W0 - IN - RENT - paid, SYSTEM_PROGRAM));
    } });
    expect((await quote(mk({ rpc: run(0n, fees) }), body())).statusCode).toBe(200);
    expect(await err(mk({ rpc: run(fees + 1n, fees + 1n) }), body())).toEqual([502, 'swap_unavailable']); // the gain is not counted, the loss is
  });

  it('an Approve to the same delegate with a larger amount is refused; the same amount passes', async () => {
    const tok = (delegated: bigint) => tokAcc({ mint: STRANGER, amount: 5n, delegate: OTHER, delegated });
    const run = (after: bigint) => mintRpc(undefined, { mut: (w) => { w.pre.set(OTHER_TOK, tok(10n)); w.post.set(OTHER_TOK, tok(after)); } });
    expect((await quote(mk({ rpc: run(10n) }), body())).statusCode).toBe(200);
    expect((await quote(mk({ rpc: run(9n) }), body())).statusCode).toBe(200);
    expect(await err(mk({ rpc: run(11n) }), body())).toEqual([502, 'swap_unavailable']);
  });

  // ---- review follow-ups (scry-9t0.87): general key rule, the fee of the simulation, the slot of the read
  const heldBy = (w: string, at: number, size = 200) => { const d = new Uint8Array(size); d.set(getAddressEncoder().encode(address(w)), at); return d; };
  const keyed = (pre: Uint8Array<ArrayBuffer>, post: Uint8Array<ArrayBuffer> | null, o: { owner?: string; postOwner?: string } = {}) => (w: World) => {
    w.pre.set(OTHER_TOK, rawAcc(1_000_000n, o.owner ?? STRANGER, pre));
    if (post) w.post.set(OTHER_TOK, rawAcc(1_000_000n, o.postOwner ?? o.owner ?? STRANGER, post));
  };
  const ok200 = async (rpc: Rpc) => expect((await quote(mk({ rpc }), body())).statusCode).toBe(200);
  const refused = async (rpc: Rpc) => expect(await err(mk({ rpc }), body())).toEqual([502, 'swap_unavailable']);

  it('an account that held the wallet key keeps it at every offset, its owner and its existence; growing, new and keyless accounts pass', async () => {
    const two = heldBy(WALLET, 8); two.set(getAddressEncoder().encode(address(WALLET)), 100);
    const mutated = (d: Uint8Array<ArrayBuffer>, at: number) => { const c = d.slice(); c[at] = c[at]! ^ 1; return c; };
    await ok200(mintRpc(undefined, { mut: keyed(two, two.slice()) })); // unchanged
    await ok200(mintRpc(undefined, { mut: keyed(two, mutated(two, 7)) })); // other bytes may change
    await ok200(mintRpc(undefined, { mut: keyed(two, new Uint8Array([...two, ...new Uint8Array(50)])) })); // grows
    await ok200(mintRpc(undefined, { mut: keyed(new Uint8Array(100).fill(3), null) })); // never held the key: may be closed
    await ok200(mintRpc(undefined, { mut: (w) => w.post.set(OTHER_TOK, rawAcc(1n, STRANGER, heldBy(WALLET, 4))) })); // new account
    await refused(mintRpc(undefined, { mut: keyed(two, mutated(two, 8)) })); // first copy changed (a stake account's authority)
    await refused(mintRpc(undefined, { mut: keyed(two, mutated(two, 131)) })); // second copy changed
    await refused(mintRpc(undefined, { mut: keyed(two, new Uint8Array(50)) })); // shrunk past an offset
    await refused(mintRpc(undefined, { mut: keyed(two, null) })); // closed
    await refused(mintRpc(undefined, { mut: keyed(two, two.slice(), { postOwner: OTHER }) })); // reassigned
    await refused(mintRpc(undefined, { mut: keyed(heldBy(WALLET, 4, 82), heldBy(STRANGER, 4, 82), { owner: TOKEN_PROGRAM }) })); // a mint whose authority is handed over
  });

  it('an account of the answer that cannot be decoded after the simulation is refused, not skipped', async () => {
    await refused(mintRpc(undefined, { mut: (w) => { w.pre.set(OTHER_TOK, rawAcc(1n, STRANGER, heldBy(WALLET, 4))); w.post.set(OTHER_TOK, { ...rawAcc(1n, STRANGER), data: ['AAAA', 'base58'] }); } }));
  });

  it('the fee comes from the simulation answer: the priority estimate is no allowance for a stranger; a route without builtin instructions is not refused on the estimate', async () => {
    const ceiling = build({ computeBudgetInstructions: [price(25_000_000n)] }); // estimate: 5 000 000 lamports of priority fee
    const real = 5_200n, taken = 3_500_000n; // the runtime charges 5200; the wallet loses 3.5M more
    const loses = { spent: IN + real + taken, fee: real };
    expect(await err(mk({ fetch: okFetch(ceiling), rpc: mintRpc(undefined, loses) }), body())).toEqual([502, 'swap_unavailable']);
    expect((await quote(mk({ fetch: okFetch(ceiling), rpc: mintRpc(undefined, { spent: IN + real, fee: real }) }), body())).statusCode).toBe(200);
    expect((await quote(mk({ fetch: okFetch(ceiling), rpc: mintRpc(undefined, { spent: IN + real + 1n, fee: real }) }), body())).statusCode).toBe(502);
    // no builtin instructions: the estimate is 5000, the simulation reports 8000 (and the wallet pays it)
    const bare = okFetch(build({ computeBudgetInstructions: [] }));
    expect((await quote(mk({ fetch: bare, rpc: mintRpc(undefined, { spent: IN + 8_000n, fee: 8_000n }) }), body())).statusCode).toBe(200);
    // no fee in the answer (null or absent): the estimate stays as the fallback
    expect((await quote(mk({ fetch: bare, rpc: mintRpc(undefined, { spent: IN + 5_000n, fee: null }) }), body())).statusCode).toBe(200);
    expect(await err(mk({ fetch: bare, rpc: mintRpc(undefined, { spent: IN + 8_000n }) }), body())).toEqual([502, 'swap_unavailable']);
    await refused(mintRpc(undefined, { fee: -1n })); // not a fee
  });

  it('the simulation must not be older than the read of the state before: retried once with minContextSlot, then refused', async () => {
    const calls: { m: string; args: unknown[] }[] = [];
    await ok200(mintRpc(undefined, { preSlot: 100n, simSlot: 100n })); // same slot
    await ok200(mintRpc(undefined, { preSlot: 100n, simSlot: 105n })); // the simulation is newer
    await ok200(mintRpc(undefined, { preSlot: 100n, simSlot: 99n, retrySlot: 101n, calls })); // older: one retry, which the node answers from a newer slot
    const sims = calls.filter((c) => c.m === 'simulateTransaction');
    expect(sims).toHaveLength(2);
    expect((sims[0]!.args[1] as { minContextSlot?: bigint }).minContextSlot).toBeUndefined();
    expect((sims[1]!.args[1] as { minContextSlot?: bigint }).minContextSlot).toBe(100n);
    await refused(mintRpc(undefined, { preSlot: 100n, simSlot: 99n })); // the retry is still older
    await refused(mintRpc(undefined, { preSlot: 100n, simSlot: 99n, retrySlot: 99n }));
    await refused(mintRpc(undefined, { preSlot: null })); // no slot on the read
    await refused(mintRpc(undefined, { simSlot: null })); // no slot on the simulation
  });

  it('an account that held the wallet key may not lose lamports: drained with its data intact (stake, nonce) is refused as closed, one lamport less is refused, equal or more passes', async () => {
    const stake = heldBy(WALLET, 12, 200); stake.set(getAddressEncoder().encode(address(WALLET)), 44);
    const nonce = heldBy(WALLET, 8, 80);
    const withLamports = (d: Uint8Array<ArrayBuffer>, before: bigint, after: bigint, dataAfter: Uint8Array<ArrayBuffer> = d.slice()) => mintRpc(undefined, { mut: (w) => { w.pre.set(OTHER_TOK, rawAcc(before, STRANGER, d)); w.post.set(OTHER_TOK, rawAcc(after, STRANGER, dataAfter)); } });
    for (const d of [stake, nonce]) {
      await refused(withLamports(d, 5_000_000_000n, 0n)); // whole withdraw: the bytes stay, the lamports are gone
      await refused(withLamports(d, 5_000_000_000n, 4_999_999_999n)); // one lamport
      await ok200(withLamports(d, 5_000_000_000n, 5_000_000_000n));
      await ok200(withLamports(d, 5_000_000_000n, 5_000_000_001n));
    }
    const grown = new Uint8Array([...nonce.slice(0, 60), 9, 9, ...nonce.slice(62)]); // a pool-like account: data changes, lamports grow
    await ok200(withLamports(nonce, 1_000_000n, 2_000_000n, grown));
  });

  it('the fee of the answer is bounded: base fee + priority ceiling + slack passes, one lamport above is refused', async () => {
    const top = NETWORK_FEE_LAMPORTS + MAX_PRIORITY_FEE_LAMPORTS + FEE_SLACK_LAMPORTS;
    await ok200(mintRpc(undefined, { fee: top, spent: IN + top }));
    await refused(mintRpc(undefined, { fee: top + 1n, spent: IN + top + 1n }));
    await refused(mintRpc(undefined, { fee: 10_000_000_000n, spent: IN + 5_000_000_000n }));
  });

  it('the retry shares the one budget of the read and the simulation: a slow first simulation leaves the retry only what is left', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const base = mintRpc(undefined, { preSlot: 100n, simSlot: 99n }) as unknown as Record<string, unknown>;
      let n = 0;
      const rpc = { ...base, simulateTransaction: (...a: unknown[]) => (n++ === 0
        ? { send: () => new Promise((res) => setTimeout(() => res((base.simulateTransaction as (...x: unknown[]) => { send(): Promise<unknown> })(...a).send()), 2_000)) }
        : { send: () => new Promise(() => {}) }) } as unknown as Rpc;
      const run = simulateSwap(rpc, { tx: GOOD, wallet: WALLET, mint: MINT, tokenProgram: TOKEN_PROGRAM, inLamports: IN, minOut: MIN_OUT, priorityFee: PRIO, writable: [WALLET, ATA1], lookups: [], budgetMs: 3_000 });
      let done = false;
      void run.then(() => { done = true; });
      while (n === 0) await new Promise((r) => setImmediate(r)); // the address derivation is real async work: the timers start after it
      await vi.advanceTimersByTimeAsync(3_000);
      expect(done).toBe(true); // 2000 for the first answer + 1000 left for the retry, not another 3000
      expect(await run).toMatchObject({ ok: false });
    } finally { vi.useRealTimers(); }
  });
});

describe('priorityFeeLamports limit cap', () => {
  it('a limit above 1 400 000 is priced as 1 400 000, as the network caps it', () => {
    const ix = (data: number[]) => ({ programAddress: address(CB), data: Uint8Array.from(data) });
    const lim = new DataView(new ArrayBuffer(4)); lim.setUint32(0, 5_000_000, true);
    const pr = new DataView(new ArrayBuffer(8)); pr.setBigUint64(0, 1_000_000n, true);
    expect(priorityFeeLamports([ix([2, ...new Uint8Array(lim.buffer)]), ix([3, ...new Uint8Array(pr.buffer)])])).toBe(1_400_000n);
  });
});

describe('hasMainnetRpc', () => {
  it('needs a Helius key or an explicit URL', () => {
    expect(hasMainnetRpc({})).toBe(false);
    expect(hasMainnetRpc({ HELIUS_API_KEY: 'k' })).toBe(true);
    expect(hasMainnetRpc({ SOLANA_RPC_URL: 'https://rpc.example' })).toBe(true);
  });
});

const REDIS = process.env.SCRY_TEST_REDIS_URL;
describe.skipIf(!DB || !REDIS)('quote limit per wallet (Postgres + Redis)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>;
  let redis: Redis, app: FastifyInstance, calls: Call[];
  const prefix = `t-${rnd().slice(0, 8)}:`;
  const B = (o: Record<string, unknown> = {}) => ({ mint: MINT, cluster: 'mainnet', wallet: WALLET, amount: { value: 0.1, unit: 'SOL' }, arm: null, ...o });
  const q = async (payload: unknown, w = WALLET, extra: Record<string, string> = {}) => app.inject({ method: 'POST', url: routes.tradeQuote.path, payload: payload as never, headers: { authorization: `Bearer ${await jwtFor(w)}`, ...extra } });
  const key = (cluster: string, w = WALLET) => `${prefix}rl:quote:${cluster}:${w}`;
  const minKey = (cluster: string, w = WALLET) => `${prefix}rl:quote-min:${cluster}:${w}`;
  const IT = `it-${rnd()}`, IH = sha256(IT).slice(0, 32);
  const instHour = `${prefix}rl:quote-install:${IH}`, instMin = `${prefix}rl:quote-install-min:${IH}`, ipKey = `${prefix}rl:quote-ip:127.0.0.1`;
  const withInstall = { 'x-install-token': IT };
  beforeEach(async () => { const ks = await redis.keys(`${prefix}*`); if (ks.length) await redis.del(...ks); vi.restoreAllMocks(); });
  beforeAll(async () => {
    tdb = await createTestDb(DB!); redis = new Redis(REDIS!); calls = [];
    app = buildApp({
      pingDb: async () => 1, pingRedis: async () => 1, auth: { ...authDeps, redis, prefix },
      trade: { db: drizzle(tdb.pg), rpc: () => mintRpc(), idl: loadIdl(), findPool: async () => null, jupiter: createJupiter({ apiKey: KEY, fetch: okFetch(build(), calls) }), mainnetRpc: true, rpcBudgetMs: 50 },
    });
  });
  afterAll(async () => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await Promise.all(extra.map((x) => x.close())); await app.close(); redis.disconnect(); await tdb.drop();
  });

  it('passes up to the limit, then answers 429 with Retry-After and no upstream call; other wallet and cluster are unaffected; the window resets', async () => {
    await redis.set(key('mainnet'), String(239), 'EX', 3600);
    expect((await q(B())).statusCode).toBe(200); // the last allowed one
    const before = calls.length;
    const r = await q(B());
    expect(r.statusCode).toBe(429);
    expect(ApiError.parse(r.json()).error.code).toBe('rate_limited');
    const wait = Number(r.headers['retry-after']);
    expect(Number.isInteger(wait) && wait >= 1 && wait <= 3600).toBe(true);
    expect(calls.length).toBe(before); // a refused request costs nothing upstream
    expect((await q(B({ wallet: OTHER }), OTHER)).statusCode).not.toBe(429); // another wallet (502: the stand-in Jupiter transaction is for WALLET)
    expect((await q(B({ cluster: 'devnet' }))).statusCode).toBe(404); // the devnet counter is separate: it passed the limit (no pool)
    expect(await redis.get(key('devnet'))).toBe('1');
    // the identity is the session's, not the body's: a body wallet of another user is refused before counting
    expect((await q(B({ wallet: OTHER }))).statusCode).toBe(403);
    expect(await redis.get(key('mainnet', OTHER))).toBe('1'); // counted once (the 403 was not)
    // window end: the key expires, the wallet is served again
    await redis.pexpire(key('mainnet'), 1);
    for (let i = 0; i < 50 && await redis.exists(key('mainnet')); i++) await new Promise((res) => setTimeout(res, 5));
    expect((await q(B())).statusCode).toBe(200);
  });
  it('an invalid body is not counted', async () => {
    await redis.del(key('mainnet', STRANGER));
    expect((await q({ nope: 1 }, STRANGER)).statusCode).toBe(400);
    expect(await redis.exists(key('mainnet', STRANGER))).toBe(0);
  });
  it('minute window: 20 pass, the 21st is 429 with its own Retry-After, the hour window still counts, every key has an expiry', async () => {
    for (let i = 0; i < 20; i++) expect((await q(B(), WALLET, withInstall)).statusCode).toBe(200);
    const before = calls.length;
    const r = await q(B(), WALLET, withInstall);
    expect(r.statusCode).toBe(429);
    expect(ApiError.parse(r.json()).error.code).toBe('rate_limited');
    const wait = Number(r.headers['retry-after']);
    expect(wait >= 1 && wait <= 60).toBe(true);
    expect(calls.length).toBe(before);
    expect(await redis.get(minKey('mainnet'))).toBe('21');
    // the refused one stopped at the wallet minute counter: every later counter still holds 20
    for (const k of [key('mainnet'), instMin, instHour, ipKey]) expect(await redis.get(k), k.slice(prefix.length)).toBe('20');
    // the route sets the exact expiry itself on the keys it creates (60 s and 3600 s windows)
    for (const [k, win] of [[minKey('mainnet'), 60], [instMin, 60], [key('mainnet'), 3600], [instHour, 3600], [ipKey, 3600]] as const) {
      const ttl = await redis.ttl(k);
      expect(ttl >= win - 5 && ttl <= win, `${k.slice(prefix.length)} ${ttl}`).toBe(true);
    }
  });
  it('order: a request refused at the wallet counter leaves the install and address counters untouched', async () => {
    await redis.set(minKey('mainnet'), '20', 'EX', 40);
    const before = calls.length;
    const r = await q(B(), WALLET, withInstall);
    expect(r.statusCode).toBe(429);
    expect(Number(r.headers['retry-after'])).toBeLessThanOrEqual(40);
    expect(await redis.exists(key('mainnet'), instMin, instHour, ipKey)).toBe(0);
    expect(calls.length).toBe(before);
    await redis.set(key('mainnet'), '240', 'EX', 3000); // the wallet hour counter too: install and address stay untouched
    await redis.del(minKey('mainnet'));
    expect((await q(B(), WALLET, withInstall)).statusCode).toBe(429);
    expect(await redis.exists(instMin, instHour, ipKey)).toBe(0);
  });
  it('install token quotas: refused at the install counter, the address counter is not touched, nothing upstream', async () => {
    await redis.set(instMin, '40', 'EX', 33);
    const before = calls.length;
    const r = await q(B(), WALLET, withInstall);
    expect(r.statusCode).toBe(429);
    expect(Number(r.headers['retry-after'])).toBeLessThanOrEqual(33);
    expect(Number(r.headers['retry-after'])).toBeGreaterThanOrEqual(30);
    expect(await redis.exists(instHour, ipKey)).toBe(0);
    expect(calls.length).toBe(before);
    await redis.del(instMin);
    await redis.set(instHour, '480', 'EX', 3000);
    expect((await q(B(), WALLET, withInstall)).statusCode).toBe(429);
    expect(await redis.exists(ipKey)).toBe(0);
    expect(calls.length).toBe(before);
    expect((await q(B(), WALLET, { 'x-install-token': `${IT}-other` })).statusCode).toBe(200); // another install is not affected
  });
  it('address quota is checked last: refused with its own Retry-After after every other counter counted', async () => {
    await redis.set(ipKey, '1200', 'EX', 777);
    const before = calls.length;
    const r = await q(B(), WALLET, withInstall);
    expect(r.statusCode).toBe(429);
    expect(Number(r.headers['retry-after'])).toBeLessThanOrEqual(777);
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(770);
    for (const k of [minKey('mainnet'), key('mainnet'), instMin, instHour]) expect(await redis.get(k)).toBe('1');
    expect(calls.length).toBe(before);
  });
  it.each([['wallet minute', 20], ['wallet hour', 240], ['install minute', 40], ['install hour', 480], ['address hour', 1200]] as const)('the %s limit is %i: the last one passes, the next is 429', async (name, limit) => {
    const k = { 'wallet minute': minKey('mainnet'), 'wallet hour': key('mainnet'), 'install minute': instMin, 'install hour': instHour, 'address hour': ipKey }[name];
    await redis.set(k, String(limit - 1), 'EX', 50);
    expect((await q(B(), WALLET, withInstall)).statusCode).toBe(200);
    expect((await q(B(), WALLET, withInstall)).statusCode).toBe(429);
  });
  const extra: FastifyInstance[] = [];
  const cgApp = (cg: CgClient, findPool: () => Promise<string | null> = async () => null) => {
    const a = buildApp({
      pingDb: async () => 1, pingRedis: async () => 1, auth: { ...authDeps, redis, prefix },
      trade: { db: drizzle(tdb.pg), rpc: () => mintRpc(), cg, idl: loadIdl(), findPool, jupiter: createJupiter({ apiKey: KEY, fetch: okFetch(build(), calls) }), mainnetRpc: true, rpcBudgetMs: 50 },
    });
    extra.push(a);
    return a;
  };
  const qa = async (a: FastifyInstance, payload: unknown, w = WALLET, extra: Record<string, string> = {}) => a.inject({ method: 'POST', url: routes.tradeQuote.path, payload: payload as never, headers: { authorization: `Bearer ${await jwtFor(w)}`, ...extra } });
  const creditKey = `${prefix}rl:quote-cg:mainnet:${WALLET}`, creditInst = `${prefix}rl:quote-cg-install:${IH}`, creditIp = `${prefix}rl:quote-cg-ip:127.0.0.1`;
  const flush = () => new Promise((res) => setTimeout(res, 20)); // the client's cache write is not awaited
  it.each([['wallet', 600], ['install', 600], ['address', 2400]] as const)('credit cap per %s is %i per day: the last charged lookup passes, the next ones are served from cache only (no 429, no upstream call)', async (name, cap) => {
    const k = { wallet: creditKey, install: creditInst, address: creditIp }[name];
    await redis.set(k, String(cap - 1), 'EX', 80_000);
    const c = countingCg();
    const a = cgApp(c.cg);
    const r = await qa(a, B(), WALLET, withInstall);
    expect(r.statusCode).toBe(200); // the reference-price lookup was the cap-th credit; the two verdict lookups were over the cap
    expect(c.urls).toHaveLength(1);
    expect(c.urls[0]).toContain('/token_price/');
    for (let i = 0; i < 2; i++) {
      const again = await qa(a, B(), WALLET, withInstall);
      expect(again.statusCode).toBe(200);
      expect(routes.tradeQuote.response.parse(again.json()).refPriceUsd).toBeNull(); // cold cache over the cap: no price, no 429
    }
    expect(c.urls).toHaveLength(1);
  });
  it('the credit keys expire in a day window', async () => {
    await qa(cgApp(countingCg().cg), B(), WALLET, withInstall);
    for (const k of [creditKey, creditInst, creditIp]) { const ttl = await redis.ttl(k); expect(ttl > 86_390 && ttl <= 86_400, k.slice(prefix.length)).toBe(true); }
  });
  it('over the cap and at exhausted, cached values are still returned; a cache hit charges nothing', async () => {
    const c = countingCg({ cache: true });
    const a = cgApp(c.cg);
    const warm = routes.tradeQuote.response.parse((await qa(a, B(), WALLET, withInstall)).json());
    expect(warm.refPriceUsd).not.toBeNull();
    await flush();
    const calls = c.urls.length, charged = await redis.get(creditKey);
    expect(Number(charged)).toBeGreaterThan(0);
    const hit = routes.tradeQuote.response.parse((await qa(a, B(), WALLET, withInstall)).json());
    expect(hit.refPriceUsd).toBe(warm.refPriceUsd);
    expect(await redis.get(creditKey)).toBe(charged);
    expect(await redis.get(creditIp)).toBe(charged);
    await redis.set(creditKey, '600', 'EX', 80_000); // over the wallet cap
    expect(routes.tradeQuote.response.parse((await qa(a, B(), WALLET, withInstall)).json()).refPriceUsd).toBe(warm.refPriceUsd);
    c.governor.charge(1, 1000); // and exhausted
    expect(routes.tradeQuote.response.parse((await qa(a, B(), WALLET, withInstall)).json()).refPriceUsd).toBe(warm.refPriceUsd);
    expect(c.urls).toHaveLength(calls);
  });
  it('no install header: no credit key of an install is ever written', async () => {
    expect((await qa(cgApp(countingCg().cg), B())).statusCode).toBe(200);
    expect(await redis.keys(`${prefix}rl:quote-cg-install*`)).toEqual([]);
    expect(await redis.exists(creditKey, creditIp)).toBe(2);
    expect((await qa(cgApp(countingCg().cg), B(), WALLET, withInstall)).statusCode).toBe(200);
    expect(await redis.exists(creditInst)).toBe(1);
  });
  it('worst case for one address: several wallets together get at most 2400 charged lookups', async () => {
    await redis.set(creditIp, String(2400 - 10), 'EX', 80_000);
    const c = countingCg();
    const a = cgApp(c.cg);
    for (let i = 0; i < 8; i++) { const w = rnd(); await qa(a, B({ wallet: w }), w); } // 8 x 3 lookups against 10 credits left
    expect(c.urls).toHaveLength(10);
    expect(Number(await redis.get(creditIp))).toBeGreaterThanOrEqual(2400);
  });
  // fails the credit charge (rl:quote-cg incr) from the `from`-th one on; everything else in Redis works
  const failCharges = (from: number) => {
    const real = redis.multi.bind(redis);
    let n = 0;
    vi.spyOn(redis, 'multi').mockImplementation((() => {
      let bad = false;
      const r = real();
      const m = {
        incr: (k: string) => { bad = k.includes('rl:quote-cg') && ++n >= from; r.incr(k); return m; },
        expire: (...x: [string, number, 'NX']) => { r.expire(...x); return m; },
        exec: async () => (bad ? null : r.exec()),
      };
      return m;
    }) as never);
  };
  it('a verdict that was not obtained is not OK: price known, verdict lookups refused by the cap, check is WARN with check.no_verdict; a BLOCK stays BLOCK', async () => {
    await redis.set(creditKey, '599', 'EX', 80_000); // only the price lookup is charged
    const c = countingCg();
    const r = routes.tradeQuote.response.parse((await qa(cgApp(c.cg), B())).json());
    expect(c.urls).toHaveLength(1);
    expect(r.refPriceUsd).not.toBeNull();
    expect(r.verdictLevel).toBeNull();
    expect(r.check).toBe('WARN');
    expect(r.checkReasons).toEqual([{ key: 'check.no_verdict', params: {} }]); // the price is known: no_reference would be false here
    await redis.set(creditKey, '599', 'EX', 80_000);
    const far = routes.tradeQuote.response.parse((await qa(cgApp(countingCg({ prices: { [WSOL]: '150', [MINT]: '0.0131' } }).cg), B())).json());
    expect(far.check).toBe('BLOCK');
  });
  it('the buy check reads the feed record like the X-ray (scry-9t0.98): verdictLevel and its reason follow the card, CAUTION only changes the level', async () => {
    const level = async (flag?: LpFlag) => {
      const store = new Map<string, string>();
      const cache: CgCache = { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); } };
      const f = xfake([
        [/token_price/, { data: { attributes: { token_prices: { [WSOL]: '100', [MINT]: '65.78947368' } } } }],
        [/\/info(\?|$)/, infoDoc()],
        [/./, marketDoc()],
      ]);
      const cg = new CgClient({ apiKey: 'k', cache, governor: new CreditGovernor(1000), fetch: f.fetch, sleep: async () => {} });
      if (flag) await writeLpFlag(cg, MINT, flag);
      const r = routes.tradeQuote.response.parse((await qa(cgApp(cg), B())).json());
      return [r.verdictLevel, r.checkReasons.map((x) => x.key)] as const;
    };
    const rec = { at: '2026-12-12T12:00:00.000Z', usd: 50_000, lastMs: Date.parse('2026-12-12T11:50:00Z') };
    expect((await level())[0]).toBe('CLEAN');
    const danger = await level({ ...rec, pct: 50, level: 'DANGER' });
    expect(danger[0]).toBe('DANGER');
    expect(danger[1]).toContain('check.verdict_danger'); // a critical R07 makes the verdict DANGER: the buy check is WARN with that reason, never BLOCK
    expect((await level({ ...rec, pct: 20, level: 'CAUTION' }))[0]).toBe('CAUTION');
  });
  it('a Redis failure at a verdict-step charge is 500 (not a 200 without verdict); by then Jupiter /build and the price lookup have run, only that one lookup reached CoinGecko', async () => {
    const c = countingCg();
    const a = cgApp(c.cg);
    failCharges(4); // the price lookup charges 3 scopes (wallet, install, address); the next charge is the verdict step's
    const before = calls.length;
    expect((await qa(a, B(), WALLET, withInstall)).statusCode).toBe(500);
    expect(c.urls).toHaveLength(1);
    expect(calls.length).toBe(before + 1);
  });
  it('the devnet price lookup is metered too: it charges the credit key, and a failed charge is 500 with no CoinGecko call', async () => {
    const c = countingCg();
    const a = cgApp(c.cg, async () => rnd());
    await qa(a, B({ cluster: 'devnet' }));
    expect(Number(await redis.get(`${prefix}rl:quote-cg:devnet:${WALLET}`))).toBeGreaterThanOrEqual(1);
    const urls = c.urls.length;
    failCharges(1);
    expect((await qa(a, B({ cluster: 'devnet' }))).statusCode).toBe(500);
    expect(c.urls).toHaveLength(urls);
  });
  it('fails closed at the credit step: a Redis failure there is 500, no CoinGecko call, no Jupiter call', async () => {
    const c = countingCg();
    const a = cgApp(c.cg);
    const real = redis.multi.bind(redis);
    vi.spyOn(redis, 'multi').mockImplementation((() => {
      let bad = false;
      const r = real();
      const m = {
        incr: (k: string) => { bad = k.includes('rl:quote-cg'); r.incr(k); return m; },
        expire: (...x: [string, number, 'NX']) => { r.expire(...x); return m; },
        exec: async () => (bad ? null : r.exec()),
      };
      return m;
    }) as never);
    const before = calls.length;
    expect((await qa(a, B(), WALLET, withInstall)).statusCode).toBe(500);
    expect(c.urls).toHaveLength(0);
    expect(calls.length).toBe(before);
  });
  it('without a limiter dependency the route refuses (503), never passes', async () => {
    const bare = Fastify();
    await bare.register(tradeRoutes, { db: {} as never, rpc: () => mintRpc(), idl: loadIdl(), findPool: async () => null, auth: async (req) => { req.wallet = WALLET; } });
    const before = calls.length;
    const r = await bare.inject({ method: 'POST', url: routes.tradeQuote.path, payload: B({ cluster: 'devnet' }) as never });
    expect(r.statusCode).toBe(503);
    expect(calls.length).toBe(before);
    await bare.close();
  });
  it.each([[0, '1'], [-2, '1'], [-1, '60'], [42, '42']])('Retry-After for a remaining time of %i is %s', async (ttl, want) => {
    await redis.set(minKey('mainnet'), '20', 'EX', 50); // the next hit is over the minute limit
    vi.spyOn(redis, 'ttl').mockResolvedValueOnce(ttl);
    const r = await q(B());
    expect(r.statusCode).toBe(429);
    expect(r.headers['retry-after']).toBe(want); // -1 (no expiry): the counter's own window
  });
  it.each([
    ['an error reply for one command', [[Object.assign(new Error('OOM'), { name: 'ReplyError', code: 'OOM' }), null], [null, 1]]],
    ['a non-numeric count', [[null, 'many'], [null, 1]]],
    ['an aborted transaction', null],
  ])('fails closed on %s: 500, no upstream call', async (_n, exec) => {
    const m = { incr: () => m, expire: () => m, exec: async () => exec };
    vi.spyOn(redis, 'multi').mockReturnValue(m as never);
    const before = calls.length;
    expect((await q(B())).statusCode).toBe(500);
    expect(calls.length).toBe(before);
  });
});
