import { routes } from '@scry/shared';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import type { CgClient } from '../cg/client.js';
import { WSOL } from '../dex/damm-v2.js';
import { loadIdl } from '../guard/ix.js';
import type { Rpc } from '../rpc/client.js';
import { createTestDb } from '../testdb.js';
import { fillOf } from './fill.js';
import { authDeps, cgWith, jwtFor, rnd } from './testkit.js';
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from './tx.js';

const WALLET = rnd(), MINT = rnd(), STRANGER = rnd();
const timed = <T>(c: { send(): Promise<T> }) => c.send();
const RENT = 2_039_280n;
type TB = { accountIndex: number; mint: string; owner: string; programId?: string; uiTokenAmount: { amount: string; decimals: number } };
const tb = (accountIndex: number, amount: bigint, o: { mint?: string; owner?: string; programId?: string; decimals?: number } = {}): TB =>
  ({ accountIndex, mint: o.mint ?? MINT, owner: o.owner ?? WALLET, programId: o.programId ?? TOKEN_PROGRAM, uiTokenAmount: { amount: amount.toString(), decimals: o.decimals ?? 6 } });
/** A confirmed jsonParsed transaction: the wallet paid `fee` and 0.1 SOL into the swap (plus rent for new accounts, held at postBalances). */
const txOf = (o: { payer?: string; err?: unknown; pre?: TB[]; post?: TB[]; spent?: bigint; fee?: bigint; post1?: bigint; pre2?: bigint; ret?: bigint } = {}) => ({
  transaction: { message: { accountKeys: [{ pubkey: o.payer ?? WALLET, signer: true }] } },
  meta: {
    err: o.err ?? null, fee: o.fee ?? 5_180n, preBalances: [10_000_000_000n, 0n, o.pre2 ?? 0n],
    postBalances: [10_000_000_000n - (o.spent ?? 100_000_000n) - (o.fee ?? 5_180n) + (o.ret ?? 0n), o.post1 ?? 0n, 0n], preTokenBalances: o.pre ?? [], postTokenBalances: o.post ?? [],
  },
});
const rpcOf = (v: unknown, calls: unknown[] = []) => ({ getTransaction: (...a: unknown[]) => (calls.push(a), { send: async () => { if (v instanceof Error) throw v; return v; } }) }) as unknown as Rpc;
const fill = (v: unknown, sol: number | null = 100, calls: unknown[] = []) => fillOf(rpcOf(v, calls), 'sig', WALLET, async () => sol, timed);
const WSOL_TB = (amount: bigint) => tb(2, amount, { mint: WSOL, decimals: 9 });

describe('fillOf (no services)', () => {
  it('a buy that creates the token account: tokens received, price = USD spent / tokens, the rent of the new account is not spent', async () => {
    const calls: unknown[] = [];
    // wallet lost 0.1 SOL + fee + RENT (the new account holds RENT): spent 0.1 SOL = 10 USD for 2 tokens
    const t = txOf({ spent: 100_000_000n + RENT, post: [tb(1, 2_000_000n)], post1: RENT });
    expect(await fill(t, 100, calls)).toEqual({ outUi: 2, priceUsd: 5 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(['sig', { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]);
  });
  // the wallet buys 2 tokens; the buy closes its existing wrapped-SOL account (rent and wrapped SOL return to the fee payer)
  it('closing an existing wSOL account that held 0.05 SOL: 0.1 SOL for 2 tokens at SOL $100 is $5 each', async () => {
    const held = 50_000_000n + RENT;
    expect(await fill(txOf({ pre: [WSOL_TB(50_000_000n)], pre2: held, ret: held, post: [tb(1, 2_000_000n)] }))).toEqual({ outUi: 2, priceUsd: 5 });
  });
  it('closing an empty leftover wSOL account (rent only) does not lower the price: $5 each', async () => {
    expect(await fill(txOf({ pre: [WSOL_TB(0n)], pre2: RENT, ret: RENT, post: [tb(1, 2_000_000n)] }))).toEqual({ outUi: 2, priceUsd: 5 });
  });
  it('a 0.005 SOL buy with an empty leftover wSOL account closed is $0.25 each', async () => {
    expect(await fill(txOf({ spent: 5_000_000n, pre: [WSOL_TB(0n)], pre2: RENT, ret: RENT, post: [tb(1, 2_000_000n)] }))).toEqual({ outUi: 2, priceUsd: 0.25 });
  });
  it('a buy into an existing account: the balance before is subtracted', async () => {
    const t = txOf({ pre: [tb(1, 5_000_000n)], post: [tb(1, 7_500_000n)] });
    expect(await fill(t)).toEqual({ outUi: 2.5, priceUsd: 4 });
  });
  it('several accounts of the wallet for the mint are summed; accounts of other owners and a wSOL change are ignored', async () => {
    const t = txOf({
      pre: [tb(1, 1_000_000n), tb(3, 99n, { owner: STRANGER }), tb(4, 9n, { mint: WSOL, decimals: 9 })],
      post: [tb(1, 1_500_000n), tb(2, 500_000n), tb(3, 1_000_000_000n, { owner: STRANGER })],
    });
    expect(await fill(t)).toEqual({ outUi: 1, priceUsd: 10 });
  });
  it('a Token-2022 mint counts the same', async () => {
    const t = txOf({ post: [tb(1, 12_345_678_901n, { programId: TOKEN_2022_PROGRAM, decimals: 9 })] });
    const r = await fill(t);
    expect(r!.outUi).toBeCloseTo(12.345678901, 9);
    expect(r!.priceUsd).toBeCloseTo(10 / 12.345678901, 9);
  });
  it('no SOL price: the tokens are known, the price is null', async () => {
    expect(await fill(txOf({ post: [tb(1, 2_000_000n)] }), null)).toEqual({ outUi: 2, priceUsd: null });
  });
  it('null when the transaction cannot be read: missing, failed, not paid by the wallet, RPC error, no token gained, two tokens gained', async () => {
    const post = [tb(1, 2_000_000n)];
    expect(await fill(null)).toBeNull();
    expect(await fill(new Error('rpc down'))).toBeNull();
    expect(await fill({ transaction: { message: { accountKeys: [] } }, meta: null })).toBeNull();
    expect(await fill(txOf({ post, err: { InstructionError: [0, 'Custom'] } }))).toBeNull();
    expect(await fill(txOf({ post, payer: STRANGER }))).toBeNull();
    expect(await fill(txOf({}))).toBeNull();
    expect(await fill(txOf({ pre: [tb(1, 5n)], post: [tb(1, 4n)] }))).toBeNull();
    expect(await fill(txOf({ post: [tb(1, 5n), tb(2, 5n, { mint: STRANGER })] }))).toBeNull();
  });
});

const DB = process.env.SCRY_TEST_DATABASE_URL;
describe.skipIf(!DB)('tx/confirm fill (Postgres)', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>;
  let db: PostgresJsDatabase;
  const apps: FastifyInstance[] = [];
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); });
  afterAll(async () => { await Promise.all(apps.map((a) => a.close())); await tdb.drop(); });

  const sig = '5'.repeat(87) + '1';
  const mk = (status: unknown, tx: unknown, calls: unknown[], cg?: CgClient) => {
    const rpc = { getSignatureStatuses: () => ({ send: async () => ({ value: [status] }) }), ...(rpcOf(tx, calls) as object) } as unknown as Rpc;
    const app = buildApp({ pingDb: async () => 1, pingRedis: async () => 1, auth: authDeps, trade: { db, rpc: () => rpc, cg, idl: loadIdl(), findPool: async () => null, confirmWaitMs: 0, rpcBudgetMs: 50 } });
    apps.push(app);
    return app;
  };
  const confirm = async (app: FastifyInstance, purpose: string) =>
    app.inject({ method: 'POST', url: routes.txConfirm.path, payload: { signature: sig, purpose, cluster: 'mainnet' } as never, headers: { authorization: `Bearer ${await jwtFor(WALLET)}` } });
  const OK = { err: null, confirmationStatus: 'confirmed', slot: 1n };
  const good = txOf({ post: [tb(1, 2_000_000n)] });

  it('buy + confirmed: fill from the transaction (one getTransaction call), priced at the reference SOL price; parses with the shared schema', async () => {
    const calls: unknown[] = [];
    const r = await confirm(mk(OK, good, calls, cgWith({ [WSOL]: '100' })), 'buy');
    expect(routes.txConfirm.response.parse(r.json())).toEqual({ status: 'confirmed', refId: null, fill: { outUi: 2, priceUsd: 5 } });
    expect(calls).toHaveLength(1);
  });
  it('buy + confirmed but the transaction cannot be read: fill is null; no SOL price: priceUsd is null', async () => {
    expect((await confirm(mk(OK, null, []), 'buy')).json()).toEqual({ status: 'confirmed', refId: null, fill: null });
    expect((await confirm(mk(OK, good, []), 'buy')).json().fill).toEqual({ outUi: 2, priceUsd: null });
  });
  it('another purpose, or a status other than confirmed: no fill and no getTransaction call', async () => {
    const calls: unknown[] = [];
    for (const [status, purpose] of [[OK, 'exit'], [{ err: { x: 1 }, confirmationStatus: 'confirmed' }, 'buy'], [null, 'buy']] as const) {
      const r = await confirm(mk(status, good, calls), purpose);
      expect(r.json()).not.toHaveProperty('fill');
    }
    expect(calls).toHaveLength(0);
  });
});
