import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSigner, getSignatureFromTransaction, getAddressDecoder, type Address, type Transaction } from '@solana/kit';
import { eq } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { Redis } from 'ioredis';
import { FailedTransactionMetadata, LiteSVM } from 'litesvm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CgClient, CreditGovernor } from '../cg/client.js';
import { drills } from '../db/schema.js';
import { DAMM_V2_PROGRAM, parsePool } from '../dex/damm-v2.js';
import { DevnetDrillChain, DrillTxError, type ChainPort } from '../drill/chain-devnet.js';
import { loadDrillPacks } from '../drill/packs.js';
import { writeTestPack } from '../drill/testpack.js';
import { fakeRpc, idl } from '../keeper/testkit.js';
import { createTestDb } from '../testdb.js';
import { composeWorker } from './compose.js';

const DB = process.env.SCRY_TEST_DATABASE_URL, REDIS = process.env.SCRY_TEST_REDIS_URL;
const DAMM_SO = new URL('../../../../programs/scry-guard/tests/fixtures/damm_v2.so', import.meta.url).pathname;

// The real DevnetDrillChain on LiteSVM, composed into the worker the way worker/main.ts does it.
describe.skipIf(!DB || !REDIS)('worker wiring of the devnet drill chain', () => {
  let tdb: Awaited<ReturnType<typeof createTestDb>>, db: PostgresJsDatabase, redis: Redis, root: string;
  beforeAll(async () => { tdb = await createTestDb(DB!); db = drizzle(tdb.pg); redis = new Redis(REDIS!); root = mkdtempSync(join(tmpdir(), 'drillwire-')); writeTestPack(root, { slug: 'fake-rug', pct: 20, synthetic: true }); });
  afterAll(async () => { await tdb.drop(); redis.disconnect(); rmSync(root, { recursive: true, force: true }); });

  it('the job sets a requested row up through the chain and pulls only once feedHolds says the feed holds the pool', async () => {
    const svm = new LiteSVM().withNativeMints().withBlockhashCheck(false);
    svm.addProgramFromFile(DAMM_V2_PROGRAM, DAMM_SO);
    const port: ChainPort = {
      async blockhash() { return { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 1n << 40n } as never; },
      async send(tx: Transaction) { const r = svm.sendTransaction(tx); svm.expireBlockhash(); if (r instanceof FailedTransactionMetadata) throw new DrillTxError(r.meta().logs().join('\n')); return getSignatureFromTransaction(tx); },
      async confirm() {},
      async account(a) { const x = svm.getAccount(a); return x.exists ? { data: new Uint8Array(x.data), owner: x.programAddress, lamports: x.lamports } : null; },
      async balance(a) { return svm.getBalance(a) ?? 0n; },
    };
    const authority = await generateKeyPairSigner();
    svm.airdrop(authority.address, 20_000_000_000n as never);
    const chain = new DevnetDrillChain(authority, port);
    const judge = getAddressDecoder().decode(new Uint8Array(32).fill(77)) as string;

    const asked: string[] = []; let holds = false;
    const cg = new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1000), fetch: async () => { throw new Error('no network'); }, sleep: async () => {} });
    const packs = loadDrillPacks(root, { allowSynthetic: true, log: { warn: () => {} } as never });
    const worker = composeWorker({
      db, redis, cg, rpc: () => fakeRpc().rpc, idl, signer: null, send: (async () => {}) as never, log: { warn: () => {} },
      drill: { chain, packs, upKey: `wire:${Date.now()}`, log: { warn: () => {}, error: () => {} }, feedHolds: (o) => { asked.push(o); return holds; } },
    });

    const [row] = await db.insert(drills).values({ wallet: judge, packSlug: 'fake-rug', status: 'requested' }).returning();
    await worker.drillPass!();
    const [ready] = await db.select().from(drills).where(eq(drills.id, row!.id));
    expect(ready).toMatchObject({ status: 'ready' });
    expect(ready!.result).toMatchObject({ symbol: 'DRILL', authority: authority.address, fundedLamports: '50000000' });
    const state = parsePool(new Uint8Array((svm.getAccount(ready!.drillPool as Address) as { data: Uint8Array }).data));
    expect(state.tokenBMint).toBe(ready!.drillMint);
    expect(svm.getBalance(judge as Address)).toBe(50_000_000n); // the drip went through the chain

    // the pull is gated on feedHolds: a running drill whose watch is loaded but not held by the feed is not pulled
    await db.update(drills).set({ status: 'running', startedAt: new Date(Date.now() - 13_000), result: { ...(ready!.result as object) } }).where(eq(drills.id, row!.id));
    worker.detector.setWatches([{ id: 'w', wallet: judge, mint: ready!.drillMint!, pool: ready!.drillPool!, cluster: 'devnet', dex: 'damm_v2', mode: 'auto', sensitivity: 'normal', status: 'ARMED', protectedAmount: 1n, symbol: null, drill: true }]);
    const before = state.liquidity;
    await worker.drillPass!();
    expect(asked).toContain(`devnet:${ready!.drillMint}`);
    expect(parsePool(new Uint8Array((svm.getAccount(ready!.drillPool as Address) as { data: Uint8Array }).data)).liquidity).toBe(before);
    holds = true;
    await worker.drillPass!();
    expect(parsePool(new Uint8Array((svm.getAccount(ready!.drillPool as Address) as { data: Uint8Array }).data)).liquidity).toBeLessThan(before);
  });

  it('a pull that was sent but never confirmed keeps the row running and is never repeated: the pool holds exactly the pack share', async () => {
    const svm = new LiteSVM().withNativeMints().withBlockhashCheck(false);
    svm.addProgramFromFile(DAMM_V2_PROGRAM, DAMM_SO);
    let sends = 0, lateOn = -1, late = '';
    const port: ChainPort = {
      async blockhash() { return { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 1n << 40n } as never; },
      async send(tx: Transaction) { sends++; const r = svm.sendTransaction(tx); svm.expireBlockhash(); if (r instanceof FailedTransactionMetadata) throw new DrillTxError(r.meta().logs().join('\n'), undefined, true); const sig = getSignatureFromTransaction(tx); if (sends === lateOn) late = sig; return sig; },
      async confirm(sig) { if (sig === late) throw new DrillTxError('transaction not confirmed in time'); },
      async account(a) { const x = svm.getAccount(a); return x.exists ? { data: new Uint8Array(x.data), owner: x.programAddress, lamports: x.lamports } : null; },
      async balance(a) { return svm.getBalance(a) ?? 0n; },
    };
    const authority = await generateKeyPairSigner();
    svm.airdrop(authority.address, 20_000_000_000n as never);
    const chain = new DevnetDrillChain(authority, port);
    const judge = getAddressDecoder().decode(new Uint8Array(32).fill(78)) as string;
    const cg = new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1000), fetch: async () => { throw new Error('no network'); }, sleep: async () => {} });
    const packs = loadDrillPacks(root, { allowSynthetic: true, log: { warn: () => {} } as never });
    const worker = composeWorker({
      db, redis, cg, rpc: () => fakeRpc().rpc, idl, signer: null, send: (async () => {}) as never, log: { warn: () => {} },
      drill: { chain, packs, upKey: `wire2:${Date.now()}`, log: { warn: () => {}, error: () => {} }, feedHolds: () => true },
    });
    const [row] = await db.insert(drills).values({ wallet: judge, packSlug: 'fake-rug', status: 'requested' }).returning();
    await worker.drillPass!();
    const [ready] = await db.select().from(drills).where(eq(drills.id, row!.id));
    const liq = () => parsePool(new Uint8Array((svm.getAccount(ready!.drillPool as Address) as { data: Uint8Array }).data)).liquidity;
    const before = liq();
    await db.update(drills).set({ status: 'running', startedAt: new Date(Date.now() - 13_000) }).where(eq(drills.id, row!.id));
    worker.detector.setWatches([{ id: 'w2', wallet: judge, mint: ready!.drillMint!, pool: ready!.drillPool!, cluster: 'devnet', dex: 'damm_v2', mode: 'auto', sensitivity: 'normal', status: 'ARMED', protectedAmount: 1n, symbol: null, drill: true }]);
    lateOn = sends + 1;
    await worker.drillPass!();
    await worker.drillPass!();
    await worker.drillPass!();
    expect(sends).toBe(lateOn); // one pull transaction in all
    expect(liq()).toBe(before - (before * 20n) / 100n); // the pack's share (20 %), exactly once
    const [after] = await db.select().from(drills).where(eq(drills.id, row!.id));
    expect(after!.status).toBe('running');
    expect(after!.result).toMatchObject({ pullState: 'timeout' });
  });

  it('the worker composes with the devnet RPC unreachable; the first setup fails, a later one works once the RPC answers', async () => {
    const svm = new LiteSVM().withNativeMints().withBlockhashCheck(false);
    svm.addProgramFromFile(DAMM_V2_PROGRAM, DAMM_SO);
    let down = true;
    const port: ChainPort = {
      async blockhash() { return { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 1n << 40n } as never; },
      async send(tx: Transaction) { const r = svm.sendTransaction(tx); svm.expireBlockhash(); if (r instanceof FailedTransactionMetadata) throw new DrillTxError(r.meta().logs().join('\n')); return getSignatureFromTransaction(tx); },
      async confirm() {},
      async account(a) { const x = svm.getAccount(a); return x.exists ? { data: new Uint8Array(x.data), owner: x.programAddress, lamports: x.lamports } : null; },
      async balance(a) { return svm.getBalance(a) ?? 0n; },
      async genesis() { if (down) throw new Error('rpc unreachable'); return 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'; },
    };
    const authority = await generateKeyPairSigner();
    svm.airdrop(authority.address, 20_000_000_000n as never);
    const judge = getAddressDecoder().decode(new Uint8Array(32).fill(79)) as string;
    const cg = new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1000), fetch: async () => { throw new Error('no network'); }, sleep: async () => {} });
    const packs = loadDrillPacks(root, { allowSynthetic: true, log: { warn: () => {} } as never });
    const worker = composeWorker({
      db, redis, cg, rpc: () => fakeRpc().rpc, idl, signer: null, send: (async () => {}) as never, log: { warn: () => {} },
      drill: { chain: new DevnetDrillChain(authority, port), packs, upKey: `wire3:${Date.now()}`, log: { warn: () => {}, error: () => {} } },
    });
    const [a] = await db.insert(drills).values({ wallet: judge, packSlug: 'fake-rug', status: 'requested' }).returning();
    await worker.drillPass!();
    expect((await db.select().from(drills).where(eq(drills.id, a!.id)))[0]).toMatchObject({ status: 'failed', drillMint: null });
    down = false;
    const [b] = await db.insert(drills).values({ wallet: getAddressDecoder().decode(new Uint8Array(32).fill(80)) as string, packSlug: 'fake-rug', status: 'requested' }).returning();
    await worker.drillPass!();
    expect((await db.select().from(drills).where(eq(drills.id, b!.id)))[0]).toMatchObject({ status: 'ready' });
  });
});
