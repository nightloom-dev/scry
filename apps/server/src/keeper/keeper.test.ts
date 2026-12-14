import { randomBytes } from 'node:crypto';
import { address, generateKeyPairSigner } from '@solana/kit';
import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CgClient, CreditGovernor, type CgFetch } from '../cg/client.js';
import { autoExitStatusText } from '../detector/detector.js';
import { auditLog, executions, incidents, watches } from '../db/schema.js';
import { DAMM_V2_PROGRAM, estimateOut, parsePool, POOL_AUTHORITY, WSOL, eventAuthority } from '../dex/damm-v2.js';
import { computeBudgetIxs, configPda, executeIx, guardPda, KEEPER_CU_LIMIT, type OnChainGuard } from '../guard/ix.js';
import { createTestDb } from '../testdb.js';
import { ata, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../trade/tx.js';
import { settleExit } from '../trade/exit.js';
import { isLockTimeout } from './db.js';
import { openOrJoinIncident } from '../incidents/notifier.js';
import { createKeeper, loadKeeperSigner, KEEPER_CONFIRM_WAIT_MS, KEEPER_LOCK_TIMEOUT_MS, MAX_SENDS_PER_CALL } from './keeper.js';
import { BACKFILL_MAX_TRIES, refreshSaved, savedMissedCount } from './saved.js';
import { AMOUNT, ERR_6002, fakeRpc, idl, MINT, OUT, OWNER, POOL, poolData, PROGRAM, rnd, TREASURY, USDC, VAULT_A, VAULT_B, TOKEN_ACC, type Fake } from './testkit.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;
describe('execute instruction (no services)', () => {
  const g = (o: Partial<OnChainGuard> = {}): OnChainGuard => ({ owner: OWNER, mint: MINT, pool: POOL, floorQ64: 1n, stageB: true, bTriggerBps: 3000, protectedAmount: 5n, tokenAccount: TOKEN_ACC, quoteMint: WSOL, dex: 2, baseIsA: false, ...o });
  const guard = rnd();

  it.each([
    ['wSOL quote, Token-2022 base', WSOL, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, 0],
    ['wSOL quote, Token base', WSOL, TOKEN_PROGRAM, TOKEN_PROGRAM, 0],
    ['USDC quote with fee, Token-2022 base', USDC, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, 50],
    ['USDC quote no fee, Token base', USDC, TOKEN_PROGRAM, TOKEN_PROGRAM, 0],
  ])('%s: decodes against the IDL, accounts in program order with the IDL flags', async (_n, quote, baseProgram, quoteProgram, fee) => {
    const keeper = rnd();
    const pool = parsePool(poolData());
    const r = await executeIx(idl, PROGRAM, { keeper, guard, g: g({ quoteMint: quote }), pool, stage: 'B', minOutB: 777n, baseProgram, quoteProgram, execFeeBps: fee, treasury: address(TREASURY) });
    if (!r.ok) throw new Error('unexpected');
    const def = idl.instructions.find((i) => i.name === 'execute')!;
    expect(def.accounts.map((a) => a.name)).toEqual(['keeper', 'config', 'guard', 'owner', 'mint', 'quote_mint', 'token_account', 'temp_in', 'temp_quote', 'pool', 'base_vault', 'quote_vault', 'base_program', 'quote_program', 'dex_program', 'owner_quote', 'treasury_quote', 'treasury', 'associated_token_program', 'system_program']);
    expect(r.ix.accounts).toHaveLength(22);
    // roles: 0 readonly, 1 writable, 2 readonly signer, 3 writable signer
    expect(r.ix.accounts!.slice(0, 20).map((a, i) => [def.accounts[i]!.name, a.role])).toEqual(
      def.accounts.map((a, i) => [a.name, a.signer ? (a.writable ? 3 : 2) : a.writable && !(i === 15 && quote === WSOL) && !(i === 16 && fee === 0) ? 1 : 0]));
    const A = r.ix.accounts!.map((a) => a.address);
    expect(A[0]).toBe(keeper); expect(A[1]).toBe(await configPda(PROGRAM)); expect(A[2]).toBe(guard); expect(A[3]).toBe(OWNER);
    expect(A[7]).toBe(await ata(guard, address(MINT), baseProgram)); expect(A[8]).toBe(await ata(guard, address(quote), quoteProgram));
    expect([A[10], A[11]]).toEqual([VAULT_B, VAULT_A]); // base is token B
    expect([A[12], A[13], A[14]]).toEqual([baseProgram, quoteProgram, DAMM_V2_PROGRAM]);
    expect(A[15]).toBe(quote === WSOL ? PROGRAM : await ata(address(OWNER), address(quote), quoteProgram));
    expect(A[16]).toBe(fee > 0 ? await ata(address(TREASURY), address(quote), quoteProgram) : PROGRAM);
    expect(A[17]).toBe(TREASURY);
    expect(A.slice(20)).toEqual([POOL_AUTHORITY, await eventAuthority()]);
    expect([...r.ix.data!.slice(0, 8)]).toEqual(def.discriminator);
    expect([r.ix.data![8], new DataView(r.ix.data!.buffer, r.ix.data!.byteOffset).getBigUint64(9, true)]).toEqual([1, 777n]);
  });

  it('PumpSwap is a typed unsupported result naming the accounts with no derivation rule', async () => {
    const r = await executeIx(idl, PROGRAM, { keeper: rnd(), guard, g: g({ dex: 1 }), pool: parsePool(poolData()), stage: 'A', minOutB: 0n, baseProgram: TOKEN_PROGRAM, quoteProgram: TOKEN_PROGRAM, execFeeBps: 0, treasury: address(TREASURY) });
    expect(r).toMatchObject({ ok: false, reason: 'unsupported_dex' });
    expect(r.ok ? [] : r.missing.length).toBeGreaterThan(0);
  });

  it('the compute budget limit is above the measured maximum (183k CU) and set explicitly', () => {
    expect(KEEPER_CU_LIMIT).toBeGreaterThan(183_000);
    expect(computeBudgetIxs()[0]!.data![0]).toBe(2);
  });

  it('a missing key file path means no signer; an unreadable file fails without leaking the path', async () => {
    expect(await loadKeeperSigner(undefined)).toBeNull();
    await expect(loadKeeperSigner('/nonexistent/secret-path.json')).rejects.toThrow(/^keeper key file unreadable$/);
  });
});

describe.skipIf(!DB)('keeper autoExit (Postgres, fake RPC)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase;
  let signer: Awaited<ReturnType<typeof generateKeyPairSigner>>;
  const metrics: [string, number][] = [];
  const warns: string[] = [];
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); signer = await generateKeyPairSigner(); });
  afterAll(async () => { await tdb.drop(); });

  let n = 0;
  const setup = async (w: { mode?: 'auto' | 'call_only'; status?: 'ARMED' | 'CANCELLED' } = {}) => {
    const wallet = `W${n++}${randomBytes(4).toString('hex')}`;
    const guardAddr = await guardPda(PROGRAM, address(OWNER), address(MINT));
    const [wr] = await db.insert(watches).values({ wallet, mint: MINT, pool: POOL, dex: 'damm_v2', cluster: 'devnet', mode: w.mode ?? 'auto', sensitivity: 'normal', status: w.status ?? 'ARMED', guardPda: guardAddr, stageB: true }).returning();
    const inc = async () => (await db.insert(incidents).values({ watchId: wr!.id, level: '3', signals: {}, headline: {}, callStatus: 'pending', resolvedAt: new Date() /* one open incident per watch (unique index): the keeper does not read resolved_at, tests need several */ }).returning({ id: incidents.id }))[0]!.id;
    return { watchId: wr!.id, inc };
  };
  const keeper = (f: Fake, o: { signer?: typeof signer | null; confirmWaitMs?: number; rpcBudgetMs?: number; cg?: CgClient; db?: PostgresJsDatabase } = {}) => createKeeper({
    db: o.db ?? db, rpc: () => f.rpc, idl, signer: o.signer === undefined ? signer : o.signer, sleep: async () => {}, onMetric: (a, b) => metrics.push([a, b]),
    confirmWaitMs: o.confirmWaitMs, rpcBudgetMs: o.rpcBudgetMs, cg: o.cg, log: { warn: (_o, m) => warns.push(m) },
  });
  const cgAt = (price: { v: string }) => {
    const fetch: CgFetch = async () => ({ status: 200, headers: { get: () => null }, json: async () => ({ data: { attributes: { token_prices: { [WSOL]: price.v } } } }) });
    return new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1_000_000, () => Date.UTC(2026, 0, 1, 12)) /* fixed midday: P3 pacing must not depend on the time of day or on how many executions the shared database holds */, fetch, sleep: async () => {} });
  };
  const watchStatus = async (id: string) => (await db.select().from(watches).where(sql`id = ${id}`))[0]!.status;
  const rowsOf = async (watchId: string) => db.select().from(executions).where(sql`watch_id = ${watchId}`);

  it('A passes: sends once, records execution, timeline, watch EXECUTED, incident link, metric, amounts from the event', async () => {
    const { watchId, inc } = await setup();
    const incidentId = await inc();
    const f = fakeRpc();
    const r = await keeper(f).autoExit({ incidentId, watchId });
    const [ex] = await rowsOf(watchId);
    expect(r).toMatchObject({ status: 'executed', stage: 'A', amountOut: OUT, executionId: ex!.id, signature: f.sends[0], savedUsdEst: null });
    expect(r.status === 'executed' && r.latencyMs).toBeGreaterThanOrEqual(0);
    expect(f.sends).toHaveLength(1);
    expect(ex).toMatchObject({ status: 'confirmed', stage: 'A', signature: f.sends[0], amountIn: AMOUNT, amountOut: OUT, incidentId });
    expect((await db.select().from(incidents).where(sql`id = ${incidentId}`))[0]!.executionId).toBe(ex!.id);
    expect(await watchStatus(watchId)).toBe('EXECUTED');
    const ev = await tdb.pg`select kind, data from incident_events where incident_id = ${incidentId}`;
    expect(ev).toHaveLength(1);
    // seconds from decision to confirm with one decimal, the same number the alarm shows ("executed in 1.4 s")
    expect(ev[0]).toMatchObject({ kind: 'tx', data: { tx: f.sends[0], text: { key: 'event.auto_exit', params: { sec: Math.round(ex!.latencyMs! / 100) / 10 } } } });
    expect(metrics.some(([k]) => k === 'keeper_decision_to_confirm_ms')).toBe(true);
  });

  it('the checkpoint-0 saved estimate comes back with the result when CoinGecko answers, and is stored', async () => {
    const { watchId, inc } = await setup();
    const incidentId = await inc();
    const r = await keeper(fakeRpc(), { cg: cgAt({ v: '100' }) }).autoExit({ incidentId, watchId });
    expect(r.status === 'executed' && typeof r.savedUsdEst).toBe('number');
    expect(Number((await db.select().from(incidents).where(sql`id = ${incidentId}`))[0]!.savedUsdEst)).toBe(r.status === 'executed' ? Number(r.savedUsdEst!.toFixed(2)) : NaN);
  });

  it('the result carries amount in, token decimals and the wSOL quote read from a real-shaped transaction balance list', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc();
    const bal = (accountIndex: number, mint: string, decimals: number, amount: string) => ({ accountIndex, mint, owner: OWNER, programId: TOKEN_PROGRAM, uiTokenAmount: { amount, decimals, uiAmount: Number(amount) / 10 ** decimals, uiAmountString: String(Number(amount) / 10 ** decimals) } });
    f.preBalances = [bal(3, MINT, 6, '1000000000'), bal(4, WSOL, 9, '5')];
    f.balances = [bal(3, MINT, 6, '0'), bal(4, WSOL, 9, '60000005')];
    const r = await keeper(f).autoExit({ incidentId: await inc(), watchId });
    expect(r).toMatchObject({ status: 'executed', amountIn: AMOUNT, amountOut: OUT, tokenDecimals: 6, quoteIsWsol: true });
  });

  it.each([
    ['null entry in the post balances', undefined, [null]],
    ['non-array pre balances', {}, undefined],
    ['junk entries and a string decimals', 'x', [{ mint: MINT, uiTokenAmount: { decimals: '6' } }, 5, undefined]],
  ])('malformed token balances (%s) never change the outcome of the exit: executed, row confirmed, units unknown', async (_n, pre, post) => {
    const { watchId, inc } = await setup();
    const f = fakeRpc();
    f.preBalances = pre; f.balances = post;
    const r = await keeper(f).autoExit({ incidentId: await inc(), watchId });
    expect(r).toMatchObject({ status: 'executed', amountOut: OUT, tokenDecimals: null, quoteIsWsol: false });
    expect((await rowsOf(watchId))[0]).toMatchObject({ status: 'confirmed' });
    expect(await watchStatus(watchId)).toBe('EXECUTED');
    expect(autoExitStatusText(r as Extract<typeof r, { status: 'executed' }>, 'SYNTH')).toMatch(/^Auto-exit executed in /);
  });

  it('A fails in simulation, B passes with min_out_b = estimated output x 0.85', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc({ stageB: true, simA: 'fail' });
    const r = await keeper(f).autoExit({ incidentId: await inc(), watchId });
    expect(r).toMatchObject({ status: 'executed', stage: 'B' });
    const expected = (estimateOut(parsePool(poolData()), AMOUNT, false) * 85n) / 100n;
    expect(f.sims).toEqual([{ stage: 0, minOutB: 0n }, { stage: 1, minOutB: expected }]);
    expect(expected).toBeGreaterThan(0n);
    expect(f.sends).toHaveLength(1);
  });

  it('A passes simulation but fails on chain (real DAMM error shape): the policy re-runs once, B when A no longer passes; at most 2 sends', async () => {
    const a = await setup();
    const f = fakeRpc({ stageB: true, raiseFloor: true, failOnchain: { stage: 0, err: ERR_6002 } });
    const r = await keeper(f).autoExit({ incidentId: await a.inc(), watchId: a.watchId });
    expect(r).toMatchObject({ status: 'executed', stage: 'B' });
    expect(f.sends).toHaveLength(2);
    expect((await rowsOf(a.watchId)).map((e) => [e.stage, e.status]).sort()).toEqual([['A', 'failed'], ['B', 'confirmed']]);
    const b = await setup();
    const f2 = fakeRpc({ stageB: true, failOnchain: { stage: 0, err: { InstructionError: [2, { Custom: 6010 }] } } });
    expect(await keeper(f2).autoExit({ incidentId: await b.inc(), watchId: b.watchId })).toEqual({ status: 'manual', reason: 'program_error_6010' });
    expect(f2.sends).toHaveLength(MAX_SENDS_PER_CALL); // A passes simulation both times and fails both times: capped
    expect((await rowsOf(b.watchId)).map((e) => e.status)).toEqual(['failed', 'failed']);
    expect(await watchStatus(b.watchId)).toBe('ARMED');
    const c = await setup(); // stage B off: nothing to fall back to
    const f3 = fakeRpc({ stageB: false, raiseFloor: true, failOnchain: { stage: 0, err: ERR_6002 } });
    expect(await keeper(f3).autoExit({ incidentId: await c.inc(), watchId: c.watchId })).toEqual({ status: 'manual', reason: 'program_error_6002' });
    expect(f3.sends).toHaveLength(1);
  });

  it('both stages fail: manual naming the program errors and nothing is sent; stage B off: only A is simulated', async () => {
    const a = await setup();
    const f = fakeRpc({ stageB: true, simA: 'fail', simB: 'fail' });
    expect(await keeper(f).autoExit({ incidentId: await a.inc(), watchId: a.watchId })).toEqual({ status: 'manual', reason: 'program_error_6002;program_error_6013' });
    expect(f.sends).toHaveLength(0);
    const b = await setup();
    const f2 = fakeRpc({ stageB: false, simA: 'fail' });
    expect(await keeper(f2).autoExit({ incidentId: await b.inc(), watchId: b.watchId })).toEqual({ status: 'manual', reason: 'program_error_6002' });
    expect(f2.sims).toHaveLength(1);
    expect(await watchStatus(b.watchId)).toBe('ARMED');
  });

  it('stage B with an estimate of zero (no liquidity) is manual no_estimate and sends nothing', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc({ stageB: true, simA: 'fail', liq: 0n });
    expect(await keeper(f).autoExit({ incidentId: await inc(), watchId })).toEqual({ status: 'manual', reason: 'no_estimate' });
    expect(f.sims).toHaveLength(1);
    expect(f.sends).toHaveLength(0);
  });

  it('an underfunded keeper is manual keeper_unfunded, logged once, nothing sent', async () => {
    const f = fakeRpc({ lamports: 1_000n });
    const k = keeper(f);
    const a = await setup(), b = await setup();
    expect(await k.autoExit({ incidentId: await a.inc(), watchId: a.watchId })).toEqual({ status: 'manual', reason: 'keeper_unfunded' });
    expect(await k.autoExit({ incidentId: await b.inc(), watchId: b.watchId })).toEqual({ status: 'manual', reason: 'keeper_unfunded' });
    expect(f.sends).toHaveLength(0);
    expect(warns.filter((m) => m.includes('balance'))).toHaveLength(1);
  });

  it('a watch that is not auto or not ARMED, or no key: manual with no RPC send', async () => {
    const f = fakeRpc();
    const a = await setup({ mode: 'call_only' });
    expect(await keeper(f).autoExit({ incidentId: await a.inc(), watchId: a.watchId })).toEqual({ status: 'manual', reason: 'watch_not_auto' });
    const b = await setup({ status: 'CANCELLED' });
    expect(await keeper(f).autoExit({ incidentId: await b.inc(), watchId: b.watchId })).toEqual({ status: 'manual', reason: 'watch_not_armed' });
    const c = await setup();
    expect(await keeper(f, { signer: null }).autoExit({ incidentId: await c.inc(), watchId: c.watchId })).toEqual({ status: 'manual', reason: 'keeper_not_configured' });
    expect(f.sends).toHaveLength(0);
    expect(f.sims).toHaveLength(0);
  });

  it('a second call, a second incident and a concurrent call for the same Guard send nothing more', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc();
    const k = keeper(f);
    const [i1, i2, i3] = [await inc(), await inc(), await inc()];
    const [r1, r2] = await Promise.all([k.autoExit({ incidentId: i1, watchId }), k.autoExit({ incidentId: i2, watchId })]);
    const r3 = await k.autoExit({ incidentId: i3, watchId });
    expect(f.sends).toHaveLength(1);
    for (const r of [r1, r2, r3]) expect(r).toMatchObject({ status: 'executed', stage: 'A' });
    expect(await rowsOf(watchId)).toHaveLength(1);
    const links = await tdb.pg`select execution_id from incidents where id in ${tdb.pg([i1, i2, i3])}`;
    expect(new Set(links.map((l) => l.execution_id)).size).toBe(1);
    expect(links.every((l) => l.execution_id)).toBe(true);
  });

  it('a confirmation timeout is resolved by signature on the next call, never re-sent; the stored incident gets the link and the event', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc();
    f.confirmFrom = Infinity;
    const k = keeper(f, { confirmWaitMs: 0 });
    const i1 = await inc(), i2 = await inc();
    expect(await k.autoExit({ incidentId: i1, watchId })).toEqual({ status: 'manual', reason: 'confirmation_timeout' });
    expect(f.sends).toHaveLength(1);
    expect(await k.autoExit({ incidentId: i2, watchId })).toEqual({ status: 'manual', reason: 'execution_pending' });
    expect(f.sends).toHaveLength(1);
    f.confirmFrom = 0;
    await tdb.pg`update audit_log set ts = now() - interval '5.4 seconds' where action = 'keeper.send' and data->>'signature' = ${f.sends[0]!}`;
    const done = await k.autoExit({ incidentId: i2, watchId });
    expect(done).toMatchObject({ status: 'executed', stage: 'A', amountOut: OUT });
    const ms = done.status === 'executed' ? done.latencyMs : -1;
    expect(ms).toBeGreaterThanOrEqual(5400); // measured from the send, not from this call
    // one decimal (5.4, not 5): the incident screen shows the same number as the alarm
    expect((await tdb.pg`select data from incident_events where incident_id = ${i1} and kind = 'tx'`)[0]!.data).toMatchObject({ text: { params: { sec: Math.round(ms / 100) / 10 } } });
    expect(f.sends).toHaveLength(1);
    expect(await watchStatus(watchId)).toBe('EXECUTED');
    const [ex] = await rowsOf(watchId);
    const links = await tdb.pg`select id, execution_id from incidents where id in ${tdb.pg([i1, i2])}`;
    expect(links.every((l) => l.execution_id === ex!.id)).toBe(true); // both: the one stored in the row and the current one
    expect(await tdb.pg`select 1 from incident_events where incident_id = ${i1} and kind = 'tx'`).toHaveLength(1); // the event belongs to the row's incident
    expect(await tdb.pg`select 1 from incident_events where incident_id = ${i2} and kind = 'tx'`).toHaveLength(0);
  });

  it('a sent row with no audit record is never called expired', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc({ blockHeight: 10_000n });
    f.confirmFrom = Infinity;
    const k = keeper(f, { confirmWaitMs: 0 });
    await k.autoExit({ incidentId: await inc(), watchId });
    await tdb.pg`delete from audit_log where action = 'keeper.send' and data->>'signature' = ${f.sends[0]!}`;
    expect(await k.autoExit({ incidentId: await inc(), watchId })).toEqual({ status: 'manual', reason: 'execution_pending' });
    expect(f.sends).toHaveLength(1);
  });

  it('an expired blockhash lets the next call send a fresh transaction', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc();
    f.confirmFrom = Infinity;
    const k = keeper(f, { confirmWaitMs: 0 });
    await k.autoExit({ incidentId: await inc(), watchId });
    f.blockHeight = 101n; // past lastValidBlockHeight (100)
    f.confirmFrom = 1; // only the second transaction ever sent confirms
    await k.autoExit({ incidentId: await inc(), watchId });
    expect(f.sends).toHaveLength(2);
    expect((await rowsOf(watchId)).map((e) => e.status).sort()).toEqual(['confirmed', 'failed']);
  });

  it('an RPC that never answers ends within the budget', async () => {
    const { watchId, inc } = await setup();
    const t = Date.now();
    const r = await keeper(fakeRpc({ hangSim: true }), { rpcBudgetMs: 100 }).autoExit({ incidentId: await inc(), watchId });
    expect(r).toEqual({ status: 'manual', reason: 'rpc_timeout' });
    expect(Date.now() - t).toBeLessThan(2000);
    expect(KEEPER_CONFIRM_WAIT_MS).toBeGreaterThan(0);
  });

  it('a failure seen only at `processed` is not final: the transaction is still waited for', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc({ processedFirst: true });
    expect(await keeper(f).autoExit({ incidentId: await inc(), watchId })).toMatchObject({ status: 'executed', stage: 'A' });
    expect((await rowsOf(watchId))[0]!.status).toBe('confirmed');
  });

  it('two finalizers at once write checkpoint 0 once, on the row\'s incident only', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc();
    f.confirmFrom = Infinity;
    const cg = cgAt({ v: '100' });
    const k = keeper(f, { confirmWaitMs: 0, cg });
    const i1 = await inc(), i2 = await inc();
    await k.autoExit({ incidentId: i1, watchId }); // times out, the row is `sent`
    f.confirmFrom = 0;
    await Promise.all([k.autoExit({ incidentId: i2, watchId }), keeper(f, { cg }).autoExit({ incidentId: i2, watchId })]);
    const rec = async (i: string) => (await tdb.pg`select count(*)::int as c from audit_log where action = 'keeper.saved' and data->>'incidentId' = ${i}`)[0]!.c;
    expect(await rec(i1)).toBe(1);
    expect(await rec(i2)).toBe(0);
    await refreshSaved({ db, rpc: () => f.rpc, cg, idl });
    expect(await rec(i2)).toBe(0); // the periodic function selects by the row's incident too
    expect((await db.select().from(incidents).where(sql`id = ${i2}`))[0]!.savedUsdEst).toBeNull();
    expect(await tdb.pg`select 1 from incident_events where incident_id = ${i1} and kind = 'tx'`).toHaveLength(1);
  });

  it('a lock held by another keeper is manual execution_in_progress, not internal_error', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc();
    const incidentId = await inc();
    const r = await tdb.pg.begin(async (t) => {
      await t`select pg_advisory_xact_lock(hashtextextended(${watchId}, 0))`;
      return keeper(f).autoExit({ incidentId, watchId });
    });
    expect(r).toEqual({ status: 'manual', reason: 'execution_in_progress' });
    expect(f.sends).toHaveLength(0);
  });

  it('a lock on the incident row held elsewhere does not hang the confirmed path: execution_in_progress, then the next call completes with no second send', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc();
    const k = keeper(f);
    const i1 = await inc(), i2 = await inc();
    expect(await k.autoExit({ incidentId: i1, watchId })).toMatchObject({ status: 'executed' });
    const t0 = Date.now();
    const r = await tdb.pg.begin(async (t) => {
      await t`select id from incidents where id = ${i2} for update`;
      return k.autoExit({ incidentId: i2, watchId });
    });
    expect(r).toEqual({ status: 'manual', reason: 'execution_in_progress' });
    expect(Date.now() - t0).toBeLessThan(KEEPER_LOCK_TIMEOUT_MS + 3000);
    expect(await k.autoExit({ incidentId: i2, watchId })).toMatchObject({ status: 'executed' });
    expect(f.sends).toHaveLength(1);
  });

  it('works on an OPEN incident (the detector leaves one open per watch)', async () => {
    const { watchId } = await setup();
    const [i] = await db.insert(incidents).values({ watchId, level: '3', signals: {}, headline: {}, callStatus: 'pending' }).returning({ id: incidents.id });
    const r = await keeper(fakeRpc()).autoExit({ incidentId: i!.id, watchId });
    expect(r).toMatchObject({ status: 'executed' });
    const [row] = await db.select().from(incidents).where(sql`id = ${i!.id}`);
    expect(row!.resolvedAt).not.toBeNull(); // an executed auto-exit closes the incident in the same transaction
    expect(row!.executionId).not.toBeNull();
    // a signal after the finalize opens nothing on an EXECUTED watch
    const o = await openOrJoinIncident({ db }, { watchId, level: 3, signals: ['S1'], symbol: null, drill: false, headline: { key: 'h', params: {} } });
    expect(o).toBeNull(); // the watch is EXECUTED now: no incident is opened for it
  });

  it('a finalize on an incident the user already resolved by hand records the execution, keeps resolved_at and does not fail', async () => {
    const { watchId } = await setup();
    const t0 = new Date('2026-01-01T00:00:00Z');
    const [i] = await db.insert(incidents).values({ watchId, level: '3', signals: {}, headline: {}, callStatus: 'pending', resolvedAt: t0 }).returning({ id: incidents.id });
    expect(await keeper(fakeRpc()).autoExit({ incidentId: i!.id, watchId })).toMatchObject({ status: 'executed' });
    const [row] = await db.select().from(incidents).where(sql`id = ${i!.id}`);
    expect(row!.resolvedAt).toEqual(t0);
    expect(row!.executionId).not.toBeNull();
  });

  it('finalize crossed with the real settleExit (manual exit confirm) on one incident: no deadlock, one result, everything written', async () => {
    const { watchId } = await setup();
    const [wr] = await db.select().from(watches).where(sql`id = ${watchId}`);
    const i1 = (await db.insert(incidents).values({ watchId, level: '3', signals: {}, headline: {}, callStatus: 'pending' }).returning({ id: incidents.id }))[0]!.id; // open, like the detector's
    const f = fakeRpc();
    f.confirmFrom = Infinity;
    const k = keeper(f, { confirmWaitMs: 0 });
    await k.autoExit({ incidentId: i1, watchId }); // a `sent` row; the next call finalizes it
    f.confirmFrom = 0;
    warns.length = 0;
    // a chain where the Guard account is gone and the token account is empty: settleExit then writes the watch first and the incident second
    const chain = { getAccountInfo: () => ({ send: async () => ({ value: null }) }) } as never;
    const exit = () => settleExit({ db, rpc: () => chain, idl, findPool: async () => null }, { wallet: wr!.wallet, refId: i1, signature: 'manual-exit-signature', slot: undefined, cluster: 'devnet', timed: (c) => c.send() });
    // hold the watch row: settleExit queues on it first, finalize second (it already holds the incident row if it takes incidents before watches);
    // when the row is released the two cross exactly where a wrong lock order deadlocks
    let e!: Promise<unknown>, p!: ReturnType<typeof k.autoExit>;
    await tdb.pg.begin(async (t) => {
      await t`select id from watches where id = ${watchId} for update`;
      e = exit().catch((err: Error) => err);
      await new Promise((res) => setTimeout(res, 300));
      p = k.autoExit({ incidentId: i1, watchId });
      await new Promise((res) => setTimeout(res, 500));
    }); // released here
    const [settled, result] = [await e, await p];
    expect(settled).toBe('ok');
    expect(result).toMatchObject({ status: 'executed' });
    expect(f.sends).toHaveLength(1);
    expect(await watchStatus(watchId)).toBe('EXECUTED'); // EXECUTED wins over the CANCELLED settleExit wrote
    const [inc] = await db.select().from(incidents).where(sql`id = ${i1}`);
    expect(inc!.executionId).toBe((await rowsOf(watchId))[0]!.id);
    expect((await tdb.pg`select data->>'tx' as tx from incident_events where incident_id = ${i1} and kind = 'tx'`).map((r) => r.tx).sort()).toEqual([f.sends[0]!, 'manual-exit-signature'].sort());
    expect(warns.filter((m) => /deadlock|internal/i.test(m))).toEqual([]);
  });

  it('a deadlock (40P01), on the error or its cause, is a lock conflict: manual execution_in_progress, like a lock timeout', () => {
    expect(isLockTimeout({ code: '40P01' })).toBe(true);
    expect(isLockTimeout({ cause: { code: '40P01' } })).toBe(true);
    expect(isLockTimeout({ code: '55P03' })).toBe(true);
    expect(isLockTimeout(new Error('x'))).toBe(false);
  });

  it('an executions row deleted during the execution stops without an error log: manual execution_removed', async () => {
    const before = warns.length;
    const a = await setup();
    const f = fakeRpc();
    const send = f.rpc.sendTransaction;
    Object.assign(f.rpc, { sendTransaction: (...x: Parameters<typeof send>) => ({ send: async () => { await tdb.pg`delete from executions where watch_id = ${a.watchId}`; return send(...x).send(); } }) });
    expect(await keeper(f).autoExit({ incidentId: await a.inc(), watchId: a.watchId })).toEqual({ status: 'manual', reason: 'execution_removed' });
    // deleted between the confirmation and the finalize write
    const b = await setup();
    const g = fakeRpc();
    const get = g.rpc.getTransaction;
    Object.assign(g.rpc, { getTransaction: (...x: Parameters<typeof get>) => ({ send: async () => { await tdb.pg`delete from executions where watch_id = ${b.watchId}`; return get(...x).send(); } }) });
    expect(await keeper(g).autoExit({ incidentId: await b.inc(), watchId: b.watchId })).toEqual({ status: 'manual', reason: 'execution_removed' });
    expect(await watchStatus(b.watchId)).toBe('ARMED');
    expect(warns.slice(before)).toEqual([]);
  });

  it('a bare TypeError from the RPC layer is a bug (internal_error), not rpc_unavailable', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc();
    Object.assign(f.rpc, { getLatestBlockhash: () => { throw new TypeError('x is not a function'); } });
    expect(await keeper(f).autoExit({ incidentId: await inc(), watchId })).toEqual({ status: 'manual', reason: 'internal_error' });
  });

  it('autoExit never rejects: a database error is manual internal_error with a log line', async () => {
    const f = fakeRpc();
    expect(await keeper(f).autoExit({ incidentId: 'x', watchId: 'not-a-uuid' })).toEqual({ status: 'manual', reason: 'internal_error' });
    expect(warns).toContain('keeper internal error');
  });

  it('an unreadable event: confirmed with null amounts, amountOut null, backfilled later by refreshSaved (bounded tries)', async () => {
    const { watchId, inc } = await setup();
    const incidentId = await inc();
    const f = fakeRpc({ noEvent: true });
    const r = await keeper(f).autoExit({ incidentId, watchId });
    expect(r).toMatchObject({ status: 'executed', amountOut: null });
    expect((await rowsOf(watchId))[0]).toMatchObject({ status: 'confirmed', amountIn: null, amountOut: null });
    const g = fakeRpc(); // the event is readable now
    g.sent.push(...f.sent);
    await refreshSaved({ db, rpc: () => g.rpc, idl });
    expect((await rowsOf(watchId))[0]).toMatchObject({ amountIn: AMOUNT, amountOut: OUT });
    // bounded: a row that never yields an event is tried BACKFILL_MAX_TRIES times, then left alone
    const o = await setup();
    const h = fakeRpc({ noEvent: true });
    await keeper(h).autoExit({ incidentId: await o.inc(), watchId: o.watchId });
    for (let i = 0; i < BACKFILL_MAX_TRIES + 3; i++) await refreshSaved({ db, rpc: () => h.rpc, idl });
    expect((await tdb.pg`select count(*)::int as c from audit_log where action = 'keeper.backfill' and data->>'signature' = ${h.sends[0]!}`)[0]!.c).toBe(BACKFILL_MAX_TRIES);
  });

  it('saved estimate: recomputed at 5 min, 1 h and 24 h once per checkpoint (P3); non-finite is skipped; no CoinGecko = untouched', async () => {
    const { watchId, inc } = await setup();
    const incidentId = await inc();
    const f = fakeRpc();
    await keeper(f).autoExit({ incidentId, watchId });
    const price = { v: '100' };
    const cg = cgAt(price);
    const saved = async () => (await db.select().from(incidents).where(sql`id = ${incidentId}`))[0]!.savedUsdEst;
    expect(await refreshSaved({ db, rpc: () => f.rpc })).toBe(0);
    expect(await refreshSaved({ db, rpc: () => f.rpc, cg })).toBeGreaterThan(0); // all earlier test incidents share this database
    // proceeds 0.06 SOL = $6; 1 token at spot 1/15.2 SOL = 0.0658 SOL = $6.58: saved is negative here and negative values are kept
    expect(Number(await saved())).toBeLessThan(0);
    expect(await refreshSaved({ db, rpc: () => f.rpc, cg })).toBe(0); // checkpoint 0 already recorded
    const later = (ms: number) => new Date(Date.now() + ms);
    price.v = 'Infinity';
    const before = await saved();
    await refreshSaved({ db, rpc: () => f.rpc, cg, now: () => later(6 * 60_000) });
    expect(await saved()).toBe(before); // the checkpoint was skipped, nothing stored
    price.v = '100';
    expect(await refreshSaved({ db, rpc: () => f.rpc, cg, now: () => later(21 * 60_000) })).toBeGreaterThan(0); // a miss is retried only after SAVED_NO_PRICE_RETRY_MS
    expect(await refreshSaved({ db, rpc: () => f.rpc, cg, now: () => later(21 * 60_000) })).toBe(0);
    expect(await refreshSaved({ db, rpc: () => f.rpc, cg, now: () => later(61 * 60_000) })).toBeGreaterThan(0);
    expect(await refreshSaved({ db, rpc: () => f.rpc, cg, now: () => later(24 * 3_600_000 + 60_000) })).toBeGreaterThan(0);
    expect(await refreshSaved({ db, rpc: () => f.rpc, cg, now: () => later(25 * 3_600_000) })).toBe(0); // older than the last checkpoint window
    expect((await db.select().from(auditLog).where(sql`action = 'keeper.saved' and data->>'incidentId' = ${incidentId}`)).map((r) => (r.data as { checkpoint: number }).checkpoint).sort()).toEqual([0, 1, 2, 3]);
  });

  it('a checkpoint whose price is missing is retried no sooner than every 15 minutes', async () => {
    const { watchId, inc } = await setup();
    const f = fakeRpc();
    await keeper(f).autoExit({ incidentId: await inc(), watchId });
    let calls = 0;
    const noPrice: CgFetch = async () => { calls++; return { status: 200, headers: { get: () => null }, json: async () => ({ data: { attributes: { token_prices: {} } } }) }; };
    const cg = new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1000), fetch: noPrice, sleep: async () => {} });
    const base = Date.now() + 6 * 60_000; // checkpoint 1 (5 min) is due for the whole test
    const pass = (min: number) => refreshSaved({ db, rpc: () => f.rpc, cg, now: () => new Date(base + min * 60_000) });
    await pass(0);
    const first = calls;
    expect(first).toBeGreaterThan(0); // one call per row still owed a price (the database is shared with earlier tests)
    await pass(1); await pass(2);
    expect(calls).toBe(first); // three passes within 15 minutes: one call
    await pass(16);
    expect(calls).toBe(2 * first); // a pass after 15 minutes: one more
    expect(savedMissedCount()).toBeGreaterThan(0);
    await refreshSaved({ db, rpc: () => f.rpc, cg, now: () => new Date(base + 30 * 3_600_000) });
    expect(savedMissedCount()).toBe(0); // every row left the 25 h window: its entries are dropped
  });
});
