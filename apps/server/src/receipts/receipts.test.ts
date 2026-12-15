import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, createHmac, createPublicKey, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { routes } from '@scry/shared';
import { getAddressDecoder, getBase58Decoder, getBase58Encoder, getBase64Encoder, getCompiledTransactionMessageDecoder, getTransactionDecoder } from '@solana/kit';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../api/app.js';
import { xrayVerdicts } from '../db/schema.js';
import { loadIdl } from '../guard/ix.js';
import type { Rpc } from '../rpc/client.js';
import { MEMO_PROGRAM } from '../skr/skr.js';
import { createTestDb } from '../testdb.js';
import { canonicalJson, receiptMemo, signedBytes } from './receipts.js';
import { esc } from './page.js';
import { FACTS, HEADLINES } from './texts.js';
import { readFileSync, readdirSync } from 'node:fs';

const DB = process.env.SCRY_TEST_DATABASE_URL, REDIS = process.env.SCRY_TEST_REDIS_URL;
const rnd = () => getAddressDecoder().decode(randomBytes(32));
const sig = () => getBase58Decoder().decode(randomBytes(64));
const BLOCKHASH = rnd();
const EVIL = '<script>alert(1)</script>"onmouseover="x';

describe('canonical form', () => {
  it('key order and whitespace cannot change the signed bytes', () => {
    const a = { v: 1, mint: 'm', score: 3, nested: { b: [1, { y: 2, x: 1 }], a: null } };
    const b = JSON.parse('{ "nested": {"a": null, "b": [1, {"x": 1, "y": 2}]}, "score": 3, "mint": "m", "v": 1 }');
    expect(signedBytes(a).equals(signedBytes(b))).toBe(true);
    expect(canonicalJson(a)).toBe('{"mint":"m","nested":{"a":null,"b":[1,{"x":1,"y":2}]},"score":3,"v":1}');
  });
  it('escapes every HTML-significant character', () => {
    expect(esc(`<>&"'\``)).toBe('&#60;&#62;&#38;&#34;&#39;&#96;');
  });
});

describe.skipIf(!DB || !REDIS)('receipts (Postgres + Redis, fake RPC)', () => {
  const jwt = generateKeyPairSync('ed25519').privateKey;
  const receiptKey = generateKeyPairSync('ed25519').privateKey;
  const prefix = `t${randomBytes(4).toString('hex')}:`;
  let tdb: Awaited<ReturnType<typeof createTestDb>>, redis: Redis, db: PostgresJsDatabase, app: FastifyInstance, bare: FastifyInstance, devnet: FastifyInstance, rekeyed: FastifyInstance, slow: FastifyInstance;
  let hang = false;
  const txs = new Map<string, unknown>(), statuses = new Map<string, unknown>();
  const wrap = <T>(v: T) => ({ send: async () => v });
  const rpc = {
    getLatestBlockhash: (c: unknown) => { expect(c).toEqual({ commitment: 'confirmed' }); return wrap({ value: { blockhash: BLOCKHASH, lastValidBlockHeight: 1n } }); },
    getSignatureStatuses: (s: string[]) => wrap({ value: [statuses.get(s[0]!) ?? null] }),
    getTransaction: (s: string) => (hang ? { send: () => new Promise(() => {}) } : wrap(txs.get(s) ?? null)),
  } as unknown as Rpc;
  const bearer = async (w: string) => `Bearer ${await new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(w).setExpirationTime('5m').sign(jwt)}`;
  const post = async (a: FastifyInstance, w: string, url: string, payload: object) => a.inject({ method: 'POST', url, headers: { authorization: await bearer(w) }, payload });
  const W1 = rnd(), W2 = rnd();

  async function verdict(o: { symbol?: string; raw?: object } = {}) {
    const mint = rnd();
    const body = {
      id: 'x', mint, level: 'DANGER', score: 8, status: 'CLONE', headline: { key: 'headline.clone', params: { symbol: o.symbol ?? 'QUILL', count: 3 } },
      facts: [{ rule: 'r', severity: 'critical', group: 'liquidity', title: { key: 'fact.liquidity_pulled', params: { ago: '4 min' } }, sources: [{ endpoint: 'tokens/multi', fetchedAt: '2026-12-12T14:00:00.000Z' }] }],
      partial: false, computedBy: 'SCRY', dataAsOf: '2026-12-12T14:00:00.000Z', rulesVersion: '1',
    };
    const [r] = await db.insert(xrayVerdicts).values({ mint, level: 'DANGER', score: 8, payload: o.raw ?? body, hash: createHash('sha256').update(randomBytes(8)).digest('hex'), rulesVersion: '1' }).returning({ id: xrayVerdicts.id, hash: xrayVerdicts.hash });
    return { id: r!.id, hash: r!.hash, mint };
  }

  beforeAll(async () => {
    tdb = await createTestDb(DB!);
    db = drizzle(tdb.pg);
    redis = new Redis(REDIS!);
    const auth = { db, redis, jwtKey: jwt, domain: 'd', uri: 'u', prefix, sgtMints: async () => [] };
    const base = { pingDb: async () => 1, pingRedis: async () => 1, auth, trade: { db, rpc: () => rpc, idl: loadIdl(), findPool: async () => null, confirmWaitMs: 0, confirmPollMs: 1 } };
    app = buildApp({ ...base, receipts: { key: receiptKey, baseUrl: 'https://scry.example', cluster: 'mainnet' } });
    bare = buildApp(base);
    devnet = buildApp({ ...base, receipts: { key: receiptKey, baseUrl: 'https://scry.example', cluster: 'devnet' } });
    rekeyed = buildApp({ ...base, receipts: { key: generateKeyPairSync('ed25519').privateKey, baseUrl: 'https://scry.example', cluster: 'mainnet' } });
    slow = buildApp({ ...base, trade: { ...base.trade, rpcBudgetMs: 150, confirmGraceMs: 400 }, receipts: { key: receiptKey, baseUrl: 'https://scry.example', cluster: 'mainnet' } });
  });
  afterAll(async () => {
    await app.close(); await bare.close(); await devnet.close(); await rekeyed.close(); await slow.close();
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await tdb.drop(); redis.disconnect();
  });

  it('POST /v1/receipts: signed payload verifies with the public key over the canonical bytes; the shape matches the fixture', async () => {
    const v = await verdict();
    const r = await post(app, W1, '/v1/receipts', { verdictId: v.id });
    expect(r.statusCode).toBe(200);
    const body = routes.receipt.response.parse(r.json());
    const fixture = JSON.parse(readFileSync(new URL('../../../../packages/shared/fixtures/receipt.json', import.meta.url), 'utf8'));
    expect(Object.keys(body).sort()).toEqual(Object.keys(fixture).sort());
    expect(Object.keys(body.payload).sort()).toEqual(Object.keys(fixture.payload).sort());
    expect(body.payload).toMatchObject({ v: 1, mint: v.mint, level: 'DANGER', score: 8, headlineKey: 'headline.clone', verdictHash: v.hash, dataAsOf: '2026-12-12T14:00:00.000Z' });
    expect(body.url).toBe(`https://scry.example/r/${body.hash}`);
    // the verifier's way: public key from the page, canonical bytes, base58 signature
    const page = (await app.inject({ url: `/r/${body.hash}` })).body;
    const pk = /Public key<\/span><span class="v mono">([1-9A-HJ-NP-Za-km-z]+)</.exec(page)![1]!;
    const pub = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(getBase58Encoder().encode(pk))]), format: 'der', type: 'spki' });
    const bytes = Buffer.from(canonicalJson(body.payload), 'utf8');
    expect(verify(null, bytes, pub, Buffer.from(getBase58Encoder().encode(body.signature)))).toBe(true);
    expect(verify(null, Buffer.from(canonicalJson({ ...body.payload, score: 9 })), pub, Buffer.from(getBase58Encoder().encode(body.signature)))).toBe(false);
  });

  it('memo transaction: unsigned v0, the caller pays, one Memo instruction scry:receipt:v1:<verdictHash>', async () => {
    const v = await verdict();
    const body = routes.receipt.response.parse((await post(app, W1, '/v1/receipts', { verdictId: v.id })).json());
    expect(body.memo).toMatchObject({ cluster: 'mainnet', transactions: [{ purpose: 'receipt_memo', refId: body.hash }] });
    const msg = getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(body.memo.transactions[0]!.tx))).messageBytes);
    if (msg.version === 1) throw new Error('v0 expected');
    expect(msg.staticAccounts[0]).toBe(W1);
    expect(msg.instructions).toHaveLength(1);
    expect(msg.staticAccounts[msg.instructions[0]!.programAddressIndex]).toBe(MEMO_PROGRAM);
    expect(Buffer.from(msg.instructions[0]!.data!).toString()).toBe(receiptMemo(v.hash));
  });

  it('a repeat returns the same receipt and writes one row; another wallet gets its own', async () => {
    const v = await verdict();
    const a = (await post(app, W1, '/v1/receipts', { verdictId: v.id })).json();
    const b = (await post(app, W1, '/v1/receipts', { verdictId: v.id })).json();
    expect(b.hash).toBe(a.hash); expect(b.payload).toEqual(a.payload); expect(b.signature).toBe(a.signature);
    expect((await post(app, W2, '/v1/receipts', { verdictId: v.id })).json().hash).not.toBe(a.hash);
    expect(await tdb.pg`select 1 from receipts where verdict_id = ${v.id}`).toHaveLength(2);
  });

  it('refuses: unknown or malformed verdict (404), bad body (400), no key (503, rest of the server works)', async () => {
    const v = await verdict();
    for (const verdictId of ['00000000-0000-4000-8000-000000000000', 'nope']) {
      const r = await post(app, W1, '/v1/receipts', { verdictId });
      expect([r.statusCode, r.json().error.code]).toEqual([404, 'verdict_not_found']);
    }
    expect((await post(app, W1, '/v1/receipts', {})).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/v1/receipts', payload: { verdictId: v.id } })).statusCode).toBe(401);
    const r = await post(bare, W1, '/v1/receipts', { verdictId: v.id });
    expect([r.statusCode, r.json().error.code]).toEqual([503, 'receipts_unavailable']);
    expect((await bare.inject({ url: '/health' })).statusCode).toBe(200);
  });

  it('GET /r/{hash}: payload, key, signature, memo link once recorded, CoinGecko attribution, Computed by SCRY; CSP and cache headers', async () => {
    const v = await verdict();
    const rc = (await post(app, W1, '/v1/receipts', { verdictId: v.id })).json();
    let r = await app.inject({ url: `/r/${rc.hash}` });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/html');
    expect(r.headers['cache-control']).toBe('public, max-age=60');
    const csp = String(r.headers['content-security-policy']);
    expect(csp).toContain("default-src 'none'"); expect(csp).not.toContain('unsafe-inline'); expect(csp).not.toMatch(/script-src/);
    for (const s of [v.mint, 'DANGER', '>8<', 'Clone: 1 of 3 tokens named QUILL', v.hash, rc.signature, 'Powered by CoinGecko API', 'https://www.coingecko.com/en/api?utm_source=scry', 'Computed by SCRY', 'not anchored']) expect(r.body).toContain(s);
    expect(r.body).not.toMatch(/<script|style="/);
    // the memo is recorded by tx/confirm
    const s = sig();
    statuses.set(s, { confirmationStatus: 'confirmed', slot: 1n, err: null });
    txs.set(s, { meta: { err: null }, transaction: { message: { accountKeys: [{ pubkey: W1 }], instructions: [{ program: 'spl-memo', programId: MEMO_PROGRAM, parsed: receiptMemo(v.hash) }] } } });
    const c = await post(app, W1, routes.txConfirm.path, { signature: s, purpose: 'receipt_memo', refId: rc.hash, cluster: 'mainnet' });
    expect([c.statusCode, c.json()]).toEqual([200, { status: 'confirmed', refId: rc.hash }]);
    r = await app.inject({ url: `/r/${rc.hash}` });
    expect(r.body).toContain(`href="https://explorer.solana.com/tx/${s}"`);
    expect(r.headers['cache-control']).toContain('immutable');
  });

  it('tx/confirm receipt_memo refuses a wrong memo, another fee payer, another wallet and an unknown receipt; nothing is recorded', async () => {
    const v = await verdict(), other = await verdict();
    const rc = (await post(app, W1, '/v1/receipts', { verdictId: v.id })).json();
    const mk = (memo: string, payer = W1) => {
      const s = sig();
      statuses.set(s, { confirmationStatus: 'confirmed', slot: 1n, err: null });
      txs.set(s, { meta: { err: null }, transaction: { message: { accountKeys: [{ pubkey: payer }], instructions: [{ program: 'spl-memo', parsed: memo }] } } });
      return s;
    };
    const confirm = (w: string, s: string, refId: string) => post(app, w, routes.txConfirm.path, { signature: s, purpose: 'receipt_memo', refId, cluster: 'mainnet' });
    expect((await confirm(W1, mk(receiptMemo(other.hash)), rc.hash)).json().error.code).toBe('memo_mismatch');
    expect((await confirm(W1, mk(receiptMemo(v.hash), W2), rc.hash)).json().error.code).toBe('memo_mismatch');
    expect((await confirm(W2, mk(receiptMemo(v.hash), W2), rc.hash)).statusCode).toBe(404);
    expect((await confirm(W1, mk(receiptMemo(v.hash)), 'rc_0000000000000000')).statusCode).toBe(404);
    expect((await post(app, W1, routes.txConfirm.path, { signature: sig(), purpose: 'receipt_memo', cluster: 'mainnet' })).statusCode).toBe(400);
    expect((await tdb.pg`select memo_signature from receipts where hash = ${rc.hash}`)[0]!.memo_signature).toBeNull();
  });

  it('page escapes attacker-controlled token names; unknown or malformed hash is a 404 page', async () => {
    const v = await verdict({ symbol: EVIL });
    const rc = (await post(app, W1, '/v1/receipts', { verdictId: v.id })).json();
    const r = await app.inject({ url: `/r/${rc.hash}` });
    expect(r.statusCode).toBe(200);
    expect(r.body).not.toContain('<script'); expect(r.body).not.toContain(EVIL);
    expect(r.body).toContain('&#60;script&#62;alert(1)&#60;/script&#62;&#34;onmouseover=&#34;x');
    for (const h of ['rc_0000000000000000', 'nope', '%3Cscript%3E']) {
      const n = await app.inject({ url: `/r/${h}` });
      expect(n.statusCode).toBe(404); expect(n.headers['content-type']).toContain('text/html');
    }
  });

  it('factsDigest hashes the stored facts exactly as stored; extra fields and a missing params change nothing; the page renders', async () => {
    const facts = [{ rule: 'r', severity: 'warn', group: 'flow', title: { key: 'fact.x' }, future: { a: 1 }, sources: [] }];
    const v = await verdict({ raw: { headline: { key: 'headline.healthy' }, facts, dataAsOf: '2026-12-12T14:00:00.000Z' } });
    const r = await post(app, W1, '/v1/receipts', { verdictId: v.id });
    expect(r.statusCode).toBe(200);
    expect(r.json().payload.factsDigest).toBe(createHash('sha256').update(canonicalJson(facts)).digest('hex').slice(0, 16));
    expect((await app.inject({ url: `/r/${r.json().hash}` })).statusCode).toBe(200);
    const odd = await verdict({ raw: { headline: 5, facts: 'x', dataAsOf: 7 } });
    const o = await post(app, W1, '/v1/receipts', { verdictId: odd.id });
    expect(o.statusCode).toBe(200);
    expect((await app.inject({ url: `/r/${o.json().hash}` })).statusCode).toBe(200);
  });

  it('the receipt hash is keyed: not the unkeyed hash; a row made under another key is still served and found by a repeat POST', async () => {
    const v = await verdict();
    const a = (await post(app, W1, '/v1/receipts', { verdictId: v.id })).json();
    expect(a.hash).toMatch(/^rc_[0-9a-f]{16}$/);
    expect(a.hash).not.toBe(`rc_${createHash('sha256').update(`${v.hash}\n${W1}`).digest('hex').slice(0, 16)}`);
    expect(a.hash).not.toBe(`rc_${createHmac('sha256', '').update(`${v.hash}\n${W1}`).digest('hex').slice(0, 16)}`);
    const b = (await post(rekeyed, W1, '/v1/receipts', { verdictId: v.id })).json();
    expect(b.hash).toBe(a.hash); // found by (verdict, wallet), not recomputed
    expect((await rekeyed.inject({ url: `/r/${a.hash}` })).statusCode).toBe(200);
    expect(b.signature).not.toBe(a.signature); // the signature follows the current key
  });

  it('page: bidi and control characters stripped, long values capped, English headline text, neutral fallback', async () => {
    const v = await verdict({ symbol: `A\u202EB\u2066C\u200F\u0007D${'x'.repeat(100_000)}` });
    const rc = (await post(app, W1, '/v1/receipts', { verdictId: v.id })).json();
    const r = await app.inject({ url: `/r/${rc.hash}` });
    expect(r.body).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/);
    expect(r.body.includes('\u0007')).toBe(false);
    expect(r.body).toContain('named ABCDxxx');
    expect(r.body.length).toBeLessThan(20_000);
    expect(r.body).not.toContain('<h1>headline.clone');
    expect(r.body).toContain('<h1>Clone: 1 of 3 tokens named ABCDxxx');
    const u = await verdict({ raw: { headline: { key: 'headline.unknown_future' }, facts: [], dataAsOf: '2026-12-12T14:00:00.000Z' } });
    const ur = (await post(app, W1, '/v1/receipts', { verdictId: u.id })).json();
    expect((await app.inject({ url: `/r/${ur.hash}` })).body).toContain('<h1>SCRY verdict</h1>');
  });

  const page = async (raw: object) => {
    const v = await verdict({ raw });
    const rc = (await post(app, W1, '/v1/receipts', { verdictId: v.id })).json();
    return (await app.inject({ url: `/r/${rc.hash}` })).body;
  };
  const at = '2026-12-12T14:00:00.000Z';

  it('page: fact and headline keys render as English text, never as raw keys', async () => {
    const body = await page({ headline: { key: 'headline.freeze_authority_active', params: {} }, facts: [{ rule: 'R02', severity: 'critical', group: 'creator', title: { key: 'fact.freeze_authority_active', params: {} }, sources: [] }], dataAsOf: at });
    expect(body).toContain('<h1>Freeze authority active: tokens can be frozen</h1>');
    expect(body).toContain('Critical');
    expect(body).toContain('Freeze authority is active: accounts can be frozen');
    expect(body).not.toMatch(/fact\.|headline\./);
    const lp = await page({ headline: { key: 'headline.lp_removed', params: { pct: 40 } }, facts: [{ rule: 'R07', severity: 'warn', group: 'liquidity', title: { key: 'fact.lp_removed', params: { usd: 12345, pct: 40, ago: 240 } }, sources: [] }], dataAsOf: at });
    expect(lp).toContain('$12,345 liquidity (40%) removed 4 min ago');
    const ins = await page({ headline: { key: 'headline.insiders_exiting', params: { usd: 100000, ago: 240, k: 3, n: 5 } }, facts: [], dataAsOf: at });
    expect(ins).toContain('<h1>Insiders exiting: creator removed $100,000 of liquidity 4 min ago, 3 of 5 top traders already sold</h1>');
    const ext = await page({ headline: { key: 'headline.token_extension_risk', params: { list: 'permanent_delegate,transfer_hook' } }, facts: [], dataAsOf: at });
    expect(ext).toContain('Risky token extensions: permanent delegate, transfer hook');
  });

  it('page: an unknown fact key renders a neutral line, not the key', async () => {
    const body = await page({ headline: { key: 'headline.healthy' }, facts: [{ rule: 'r', severity: 'weird', group: 'g', title: { key: 'fact.brand_new_rule', params: { n: 2 } }, sources: [] }, { rule: 'r', severity: 'constructor', group: 'g', title: { key: 'fact.honeypot' }, sources: [] }, { rule: 'r', severity: '__proto__', group: 'g', title: { key: 'fact.honeypot' }, sources: [] }], dataAsOf: at });
    expect(body).toContain('Additional check · n: 2');
    expect(body).not.toContain('brand_new_rule');
    expect(body).not.toContain('function');
    expect(body.match(/<span class="l">Info<\/span>/g)).toHaveLength(3);
  });

  it('page: a script in a parameter is escaped in facts and headlines', async () => {
    const evil = '<script>alert(1)</script>';
    const body = await page({ headline: { key: 'headline.clone', params: { symbol: evil, count: 2 } }, facts: [{ rule: 'r', severity: 'info', group: 'g', title: { key: 'fact.news', params: { title: evil } }, sources: [] }, { rule: 'r', severity: 'info', group: 'g', title: { key: 'fact.unknown_x', params: { [evil]: evil } }, sources: [] }], dataAsOf: at });
    expect(body).not.toContain('<script>');
    expect(body).toContain('&#60;script&#62;alert(1)&#60;/script&#62;');
  });

  it('RECEIPT_CLUSTER: the memo bundle, the explorer link and tx/confirm follow it', async () => {
    const v = await verdict();
    const rc = (await post(devnet, W1, '/v1/receipts', { verdictId: v.id })).json();
    expect(rc.memo.cluster).toBe('devnet');
    const s = sig();
    statuses.set(s, { confirmationStatus: 'confirmed', slot: 1n, err: null });
    txs.set(s, { meta: { err: null }, transaction: { message: { accountKeys: [{ pubkey: W1 }], instructions: [{ program: 'spl-memo', parsed: receiptMemo(v.hash) }] } } });
    expect((await post(devnet, W1, routes.txConfirm.path, { signature: s, purpose: 'receipt_memo', refId: rc.hash, cluster: 'mainnet' })).statusCode).toBe(400);
    expect((await post(devnet, W1, routes.txConfirm.path, { signature: s, purpose: 'receipt_memo', refId: rc.hash, cluster: 'devnet' })).statusCode).toBe(200);
    expect((await devnet.inject({ url: `/r/${rc.hash}` })).body).toContain(`/tx/${s}?cluster=devnet`);
  });

  it('tx/confirm receipt_memo against a hanging node answers 502 within the shared bound', async () => {
    const v = await verdict();
    const rc = (await post(slow, W1, '/v1/receipts', { verdictId: v.id })).json();
    const s = sig();
    statuses.set(s, { confirmationStatus: 'confirmed', slot: 1n, err: null });
    hang = true;
    const t = Date.now();
    const r = await post(slow, W1, routes.txConfirm.path, { signature: s, purpose: 'receipt_memo', refId: rc.hash, cluster: 'mainnet' });
    hang = false;
    expect(r.statusCode).toBe(502);
    expect(Date.now() - t).toBeLessThan(1500);
  });
});

describe('receipt page texts', () => {
  it('every fact and headline key emitted by the server has an English text', () => {
    const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');
    const files = (readdirSync(srcDir, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('texts.ts'));
    const keys = new Set(files.flatMap((f) => readFileSync(join(srcDir, f), 'utf8').match(/['"](?:fact|headline)\.[a-z0-9_]+['"]/g) ?? []).map((k) => k.slice(1, -1)));
    expect(keys.size).toBeGreaterThan(30);
    // one-directional: texts may exist for keys whose emitter has not landed yet
    for (const k of keys) expect(k.startsWith('fact.') ? FACTS : HEADLINES, k).toHaveProperty([k]);
    for (const k of Object.keys(FACTS)) expect(HEADLINES, k).toHaveProperty([`headline.${k.slice(5)}`]); // any fact can be the top fact
  });

  it('no template contains a character the HTML escaping would need to handle', () => {
    for (const [k, v] of Object.entries({ ...FACTS, ...HEADLINES })) expect(v, k).not.toMatch(/[&<>"'`]/);
  });
});
