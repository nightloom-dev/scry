import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { routes } from '@scry/shared';
import { getAddressDecoder, getBase58Decoder, getBase64Decoder, getBase64Encoder, getCompiledTransactionMessageDecoder, getTransactionDecoder, type Address } from '@solana/kit';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { sgtClaims, votes } from '../db/schema.js';
import { loadIdl } from '../guard/ix.js';
import type { Rpc } from '../rpc/client.js';
import { createTestDb } from '../testdb.js';
import { ata, TOKEN_PROGRAM } from '../trade/tx.js';
import { MEMO_PROGRAM, tipMemo, type SkrConfig } from './skr.js';

const DB = process.env.SCRY_TEST_DATABASE_URL, REDIS = process.env.SCRY_TEST_REDIS_URL;
const rnd = () => getAddressDecoder().decode(randomBytes(32));
const sig = () => getBase58Decoder().decode(randomBytes(64));
const SKR = rnd(), DEC = 6;
const CFG: SkrConfig = { mint: SKR, cluster: 'mainnet', premiumMin: 1000 };
const b64 = (u: Uint8Array) => getBase64Decoder().decode(u);
const acc = (data: Uint8Array, owner: Address) => ({ data: [b64(data), 'base64'], owner, lamports: 1n, executable: false });
const mintData = () => { const d = new Uint8Array(82); d[44] = DEC; return d; };
const tokenData = (amount: bigint) => { const d = new Uint8Array(165); new DataView(d.buffer).setBigUint64(64, amount, true); return d; };
const atoms = (n: number) => BigInt(n) * 10n ** BigInt(DEC);

type ParsedTx = { err?: unknown; ixs: unknown[] } | null;
describe.skipIf(!DB || !REDIS)('SKR: status, tip prepare, tip check (Postgres + Redis, fake RPC)', () => {
  const jwt = generateKeyPairSync('ed25519').privateKey;
  const prefix = `t${randomBytes(4).toString('hex')}:`;
  let tdb: Awaited<ReturnType<typeof createTestDb>>, redis: Redis, db: PostgresJsDatabase, app: FastifyInstance, bare: FastifyInstance;
  let mintMissing = false;
  const balances = new Map<string, bigint>(); // token account -> amount
  const txs = new Map<string, ParsedTx>(); // signature -> transaction
  const statuses = new Map<string, unknown>();
  const BLOCKHASH = rnd();
  const wrap = <T>(v: T) => ({ send: async () => v });
  const rpc = {
    getAccountInfo: (a: string) => wrap({ value: a === SKR ? (mintMissing ? null : acc(mintData(), TOKEN_PROGRAM)) : balances.has(a) ? acc(tokenData(balances.get(a)!), TOKEN_PROGRAM) : null }),
    getLatestBlockhash: (c: unknown) => { expect(c).toEqual({ commitment: 'confirmed' }); return wrap({ value: { blockhash: BLOCKHASH, lastValidBlockHeight: 1n } }); },
    getSignatureStatuses: (s: string[]) => wrap({ value: [statuses.get(s[0]!) ?? null] }),
    getTransaction: (s: string) => { const t = txs.get(s); return wrap(t ? { meta: { err: t.err ?? null }, transaction: { message: { instructions: t.ixs } } } : null); },
  } as unknown as Rpc;

  const bearer = async (w: string) => `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(w).setExpirationTime('5m').sign(jwt)}`;
  const call = async (a: FastifyInstance, method: 'GET' | 'POST', url: string, w: string, payload?: object) =>
    a.inject({ method, url, headers: { authorization: await bearer(w) }, payload });
  const prepare = (w: string, body: object, a = app) => call(a, 'POST', routes.skrTipPrepare.path, w, body);
  const confirm = (w: string, signature: string, refId: string) => call(app, 'POST', routes.txConfirm.path, w, { signature, purpose: 'tip', refId, cluster: 'mainnet' });

  const TIPPER = rnd(), AUTHOR = rnd();
  async function flagFor(o: { confirmed?: boolean; author?: string; sgt?: string; label?: string } = {}) {
    const [r] = await db.insert(votes).values({
      sgtMint: o.sgt ?? rnd(), mint: rnd(), label: o.label ?? 'danger', wallet: o.author ?? AUTHOR, confirmedAt: o.confirmed === false ? null : new Date(),
    }).returning({ id: votes.id });
    return r!.id;
  }
  /** A transaction as `getTransaction` (jsonParsed) shows the prepared tip; `o` breaks one part. */
  async function tipTx(flagId: string, o: { amount?: number; dest?: string; mint?: string; memo?: string | null; source?: string; authority?: string; err?: unknown; extra?: boolean } = {}) {
    const ixs: unknown[] = [{
      program: 'spl-token', programId: TOKEN_PROGRAM,
      parsed: { type: 'transferChecked', info: {
        source: o.source ?? await ata(TIPPER as Address, SKR as Address, TOKEN_PROGRAM), destination: o.dest ?? await ata(AUTHOR as Address, SKR as Address, TOKEN_PROGRAM),
        mint: o.mint ?? SKR, authority: o.authority ?? TIPPER, tokenAmount: { amount: String(atoms(o.amount ?? 10)), decimals: DEC },
      } },
    }];
    if (o.extra) ixs.push(structuredClone(ixs[0]));
    if (o.memo !== null) ixs.push({ program: 'spl-memo', programId: MEMO_PROGRAM, parsed: o.memo ?? tipMemo(flagId) });
    const s = sig();
    txs.set(s, { err: o.err, ixs });
    statuses.set(s, { confirmationStatus: 'confirmed', slot: 1n, err: null });
    return s;
  }
  const tipRows = () => tdb.pg`select * from tips`;

  beforeAll(async () => {
    tdb = await createTestDb(DB!);
    db = drizzle(tdb.pg);
    redis = new Redis(REDIS!);
    const auth = { db, redis, jwtKey: jwt, domain: 'd', uri: 'u', prefix, sgtMints: async () => [] };
    const base = { pingDb: async () => 1, pingRedis: async () => 1, auth, trade: { db, rpc: () => rpc, idl: loadIdl(), findPool: async () => null, confirmWaitMs: 0, confirmPollMs: 1 } };
    app = buildApp({ ...base, skr: CFG });
    bare = buildApp(base);
  });
  afterAll(async () => {
    await app.close(); await bare.close();
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await tdb.drop(); redis.disconnect();
  });

  describe('POST /v1/skr/tip/prepare', () => {
    it('builds an unsigned v0 tx: ATA for the author, transfer_checked of the SKR mint, memo scry:tip:<flagId>', async () => {
      const id = await flagFor();
      const r = await prepare(TIPPER, { flagId: id, amount: 50 });
      expect(r.statusCode).toBe(200);
      const body = routes.skrTipPrepare.response.parse(r.json());
      expect(body).toMatchObject({ orderId: null, bundle: { cluster: 'mainnet', transactions: [{ purpose: 'tip', refId: id }] } });
      const raw = new Uint8Array(getBase64Encoder().encode(body.bundle.transactions[0]!.tx));
      const msg = getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(raw).messageBytes);
      if (msg.version === 1) throw new Error('v0 expected');
      const keys = msg.staticAccounts;
      expect(keys[0]).toBe(TIPPER); // the caller pays and signs
      const ixs = msg.instructions.map((i) => ({ program: keys[i.programAddressIndex], accounts: (i.accountIndices ?? []).map((x) => keys[x]), data: [...(i.data ?? [])] }));
      expect(ixs).toHaveLength(3);
      const transfer = ixs[1]!;
      expect(transfer.program).toBe(TOKEN_PROGRAM);
      expect(transfer.accounts).toEqual([await ata(TIPPER as Address, SKR as Address, TOKEN_PROGRAM), SKR, await ata(AUTHOR as Address, SKR as Address, TOKEN_PROGRAM), TIPPER]);
      expect(transfer.data).toEqual([12, ...new Uint8Array(new BigUint64Array([atoms(50)]).buffer), DEC]);
      expect(ixs[2]).toMatchObject({ program: MEMO_PROGRAM, data: [...new TextEncoder().encode(`scry:tip:${id}`)] });
    });

    it('refuses before building: bad amount, unknown flag, unconfirmed flag, own flag, not a danger flag, dev/unweighted author', async () => {
      const ok = await flagFor();
      expect((await prepare(TIPPER, { flagId: ok, amount: 20 })).statusCode).toBe(400);
      expect((await prepare(TIPPER, { flagId: ok })).statusCode).toBe(400);
      const code = async (r: Awaited<ReturnType<typeof prepare>>) => [r.statusCode, r.json().error.code];
      expect(await code(await prepare(TIPPER, { flagId: 'nope', amount: 10 }))).toEqual([404, 'flag_not_found']);
      expect(await code(await prepare(TIPPER, { flagId: await flagFor({ confirmed: false }), amount: 10 }))).toEqual([409, 'flag_not_confirmed']);
      expect(await code(await prepare(AUTHOR, { flagId: ok, amount: 10 }))).toEqual([403, 'own_flag']);
      expect(await code(await prepare(TIPPER, { flagId: await flagFor({ label: 'safe', confirmed: false }), amount: 10 }))).toEqual([409, 'flag_not_confirmed']);
      expect(await code(await prepare(TIPPER, { flagId: await flagFor({ sgt: 'unweighted:x' }), amount: 10 }))).toEqual([404, 'flag_not_found']);
      expect(await code(await prepare(TIPPER, { flagId: await flagFor({ author: 'not-an-address' }), amount: 10 }))).toEqual([409, 'author_unknown']);
    });

    it('answers 401 without a token and 503 skr_unavailable when SKR is not configured', async () => {
      const id = await flagFor();
      expect((await app.inject({ method: 'POST', url: routes.skrTipPrepare.path, payload: { flagId: id, amount: 10 } })).statusCode).toBe(401);
      const r = await prepare(TIPPER, { flagId: id, amount: 10 }, bare);
      expect([r.statusCode, r.json().error.code]).toEqual([503, 'skr_unavailable']);
    });
  });

  describe('tx/confirm with purpose tip (the check before anything is recorded)', () => {
    it('records a correct tip once; a second report of the same signature adds nothing and answers confirmed', async () => {
      const id = await flagFor();
      const s = await tipTx(id, { amount: 100 });
      const r = await confirm(TIPPER, s, id);
      expect([r.statusCode, r.json()]).toEqual([200, { status: 'confirmed', refId: id }]);
      expect(await confirm(TIPPER, s, id).then((x) => x.statusCode)).toBe(200);
      const rows = (await tipRows()).filter((t) => t.signature === s);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ vote_ref: id, from_wallet: TIPPER, to_wallet: AUTHOR, amount: String(atoms(100)) });
    });

    it.each([
      ['wrong amount', { amount: 11 }],
      ['wrong destination', { dest: rnd() }],
      ['wrong mint', { mint: rnd() }],
      ['source is not the caller', { authority: rnd() }],
      ['missing memo', { memo: null }],
      ['memo of another flag', { memo: 'scry:tip:other' }],
      ['two transfers', { extra: true }],
    ])('%s: error tip_mismatch, nothing recorded', async (_n, o) => {
      const id = await flagFor();
      const before = (await tipRows()).length;
      const r = await confirm(TIPPER, await tipTx(id, o as never), id);
      expect([r.statusCode, r.json().error.code]).toEqual([409, 'tip_mismatch']);
      expect(await tipRows()).toHaveLength(before);
    });

    it('a transaction that failed on chain records nothing', async () => {
      const id = await flagFor();
      const s = await tipTx(id);
      statuses.set(s, { confirmationStatus: 'confirmed', slot: 1n, err: { InstructionError: [0, 'x'] } });
      const r = await confirm(TIPPER, s, id);
      expect(r.json()).toEqual({ status: 'failed', refId: id });
      expect((await tipRows()).filter((t) => t.signature === s)).toHaveLength(0);
    });

    it('a tx the node does not serve yet is pending; another wallet cannot claim someone else\'s tip', async () => {
      const id = await flagFor();
      const s = await tipTx(id);
      const gone = sig(); statuses.set(gone, { confirmationStatus: 'confirmed', slot: 1n, err: null });
      expect((await confirm(TIPPER, gone, id)).json().status).toBe('pending');
      expect((await confirm(rnd(), s, id)).json().error.code).toBe('tip_mismatch');
    });

    it('refuses an unknown or own flag, records a tip to a flag that lost its confirmation,, and a wrong cluster', async () => {
      const s = await tipTx(await flagFor());
      expect((await confirm(TIPPER, s, 'nope')).statusCode).toBe(404);
      const open = await flagFor({ confirmed: false });
      // the gate is in prepare only: a valid on-chain tip to a flag whose vote changed meanwhile is still recorded
      expect((await confirm(TIPPER, await tipTx(open), open)).statusCode).toBe(200);
      const mine = await flagFor({ author: TIPPER });
      expect((await confirm(TIPPER, await tipTx(mine), mine)).statusCode).toBe(403);
      const id = await flagFor();
      const r = await call(app, 'POST', routes.txConfirm.path, TIPPER, { signature: await tipTx(id), purpose: 'tip', refId: id, cluster: 'devnet' });
      expect([r.statusCode, r.json().error.code]).toEqual([409, 'cluster_mismatch']);
    });
  });

  it('a missing SKR mint account answers 502 rpc_unavailable on tx/confirm and prepare, not 500', async () => {
    const id = await flagFor();
    const s = await tipTx(id);
    mintMissing = true;
    try {
      expect([(await confirm(TIPPER, s, id)).statusCode, (await prepare(TIPPER, { flagId: id, amount: 10 })).statusCode]).toEqual([502, 502]);
    } finally { mintMissing = false; }
  });

  describe('GET /v1/skr/status', () => {
    const status = async (w: string, a = app) => call(a, 'GET', routes.skrStatus.path, w);
    it('free tier with the balance read from the chain; shape parses with the contract', async () => {
      const w = rnd();
      balances.set(await ata(w as Address, SKR as Address, TOKEN_PROGRAM), atoms(250));
      const r = await status(w);
      expect(r.statusCode).toBe(200);
      expect(routes.skrStatus.response.parse(r.json())).toEqual({
        balance: String(atoms(250)), decimals: DEC, staked: null, tier: 'free', premiumReason: null, limits: { deepXrayPerDay: 20, guards: 1, watches: 3 },
      });
    });
    it('no token account is balance 0; a balance at SKR_PREMIUM_MIN is premium by skr', async () => {
      expect(routes.skrStatus.response.parse((await status(rnd())).json())).toMatchObject({ balance: '0', tier: 'free' });
      const w = rnd();
      balances.set(await ata(w as Address, SKR as Address, TOKEN_PROGRAM), atoms(1000));
      expect(routes.skrStatus.response.parse((await status(w)).json())).toMatchObject({ tier: 'premium', premiumReason: 'skr', limits: { deepXrayPerDay: null, guards: 20, watches: 50 } });
    });
    it('an SGT holder is premium by sgt', async () => {
      const w = rnd();
      await db.insert(sgtClaims).values({ sgtMint: rnd(), wallet: w });
      expect(routes.skrStatus.response.parse((await status(w)).json())).toMatchObject({ tier: 'premium', premiumReason: 'sgt' });
    });
    it('503 when SKR is not configured', async () => {
      expect((await status(rnd(), bare)).json().error.code).toBe('skr_unavailable');
    });
  });
});
