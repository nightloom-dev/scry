// Verdict receipts (SPEC 9.3): POST /v1/receipts, the unsigned memo transaction, the memo check behind POST /v1/tx/confirm
// (purpose `receipt_memo`) and the public page GET /r/{hash}. The server signs the receipt payload (ed25519, RECEIPT_SIGNING_KEY)
// but never a chain transaction: the memo is signed by the user's wallet.
import { createHash, createHmac, createPublicKey, sign, type KeyObject } from 'node:crypto';
import { IsoTime, routes, type Cluster } from '@scry/shared';
import { address, getBase58Decoder, type Signature } from '@solana/kit';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { fail } from '../api/errors.js';
import { Uuid } from '../api/ids.js';
import { receipts, xrayVerdicts } from '../db/schema.js';
import { RPC_BUDGET_MS, timedRpc, type Rpc } from '../rpc/client.js';
import { memoIx } from '../skr/skr.js';
import { unsignedV0 } from '../trade/tx.js';
import { CSP, MAX_FACTS, renderReceipt } from './page.js';

/** `baseUrl`: origin of the receipt links; `cluster`: where the memo goes and the explorer links point. */
export type ReceiptConfig = { key?: KeyObject; baseUrl: string; cluster: Cluster };
export const receiptMemo = (verdictHash: string) => `scry:receipt:v1:${verdictHash}`;
/** JSON with every object's keys sorted and no whitespace: the same value always gives the same bytes. */
export const canonicalJson = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonicalJson).join(',')}]`
    : v !== null && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(',')}}`
      : JSON.stringify(v);

const b58 = getBase58Decoder();
/** The signed bytes: UTF-8 of `canonicalJson(payload)`. */
export const signedBytes = (payload: object) => Buffer.from(canonicalJson(payload), 'utf8');
export const signPayload = (key: KeyObject, payload: object): string => b58.decode(sign(null, signedBytes(payload), key));
/** Public key, base58 (32 raw bytes). */
export const publicKeyOf = (key: KeyObject): string => b58.decode(Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x!, 'base64url'));

const HASH = /^rc_[0-9a-f]{16}$/;
/**
 * The receipt hash: HMAC-SHA256 of (verdict hash, wallet) under a secret derived from the signing key, so it cannot be
 * recomputed from public values (a 200 on /r/ would tell that a wallet saved a receipt). The hash is stored in the row and
 * looked up by that value: a later key change does not touch old rows.
 */
const receiptHash = (key: KeyObject, verdictHash: string, wallet: string) => {
  const secret = createHash('sha256').update('scry:receipt-hash:v1\n').update(key.export({ format: 'der', type: 'pkcs8' })).digest();
  return `rc_${createHmac('sha256', secret).update(`${verdictHash}\n${wallet}`).digest('hex').slice(0, 16)}`;
};

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
/** Display params: only string and number values. */
const prms = (v: unknown): Record<string, string | number> =>
  isRec(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string | number] => typeof e[1] === 'string' || typeof e[1] === 'number')) : {};

async function load(db: PostgresJsDatabase, where: ReturnType<typeof eq>) {
  const r = (await db.select({
    hash: receipts.hash, wallet: receipts.wallet, memoSignature: receipts.memoSignature, createdAt: receipts.createdAt,
    mint: xrayVerdicts.mint, level: xrayVerdicts.level, score: xrayVerdicts.score, verdictHash: xrayVerdicts.hash, body: xrayVerdicts.payload,
  }).from(receipts).innerJoin(xrayVerdicts, eq(receipts.verdictId, xrayVerdicts.id)).where(where).orderBy(asc(receipts.createdAt)).limit(1))[0];
  if (!r) return null;
  // the stored verdict is read as stored: the digest hashes its facts exactly, the display fields are read tolerantly (a bad one is skipped)
  const body = isRec(r.body) ? r.body : {};
  const headline = isRec(body.headline) ? body.headline : {};
  const dataAsOf = IsoTime.safeParse(body.dataAsOf).success ? (body.dataAsOf as string) : r.createdAt.toISOString();
  const payload = routes.receipt.response.shape.payload.parse({
    v: 1, mint: r.mint, level: r.level, score: r.score, headlineKey: str(headline.key) ?? '',
    factsDigest: createHash('sha256').update(canonicalJson(body.facts ?? null)).digest('hex').slice(0, 16),
    verdictHash: r.verdictHash, dataAsOf, issuedAt: r.createdAt.toISOString(),
  });
  const facts = (Array.isArray(body.facts) ? body.facts : []).filter(isRec).slice(0, MAX_FACTS).map((f) => {
    const t = isRec(f.title) ? f.title : {};
    return { severity: str(f.severity) ?? '', key: str(t.key) ?? '', params: prms(t.params) };
  });
  return { ...r, payload, headlineParams: prms(headline.params), facts };
}

type Refusal = { status: number; code: string; message: string };
/**
 * Memo check (after the signature confirmed). null = recorded (or already recorded); `'pending'` = the node does not serve the
 * transaction yet; a Refusal = it is not the receipt's memo and nothing was written. The receipt must be the caller's.
 */
export async function confirmReceiptMemo(
  d: { db: PostgresJsDatabase; rpc: Rpc; timed: <T>(call: { send(): Promise<T> }) => Promise<T> }, wallet: string, signature: string, hash: string,
): Promise<null | 'pending' | Refusal> {
  const rec = await load(d.db, and(eq(receipts.hash, hash), eq(receipts.wallet, wallet))!);
  if (!rec) return { status: 404, code: 'unknown_ref', message: 'unknown refId' };
  const tx = await d.timed(d.rpc.getTransaction(signature as Signature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }));
  if (!tx) return 'pending';
  const bad = (message: string): Refusal => ({ status: 409, code: 'memo_mismatch', message });
  if (tx.meta?.err) return bad('the transaction failed');
  const keys = tx.transaction.message.accountKeys as unknown as { pubkey?: string }[];
  if (keys[0]?.pubkey !== wallet) return bad('the fee payer is not the caller');
  const memos = (tx.transaction.message.instructions as unknown as { program?: string; parsed?: unknown }[]).filter((i) => i.program === 'spl-memo');
  if (memos.length !== 1 || memos[0]!.parsed !== receiptMemo(rec.verdictHash)) return bad('missing or wrong memo');
  await d.db.update(receipts).set({ memoSignature: signature }).where(and(eq(receipts.hash, hash), isNull(receipts.memoSignature)));
  return null;
}

export type ReceiptRoutesOpts = {
  jwtAuth: preHandlerAsyncHookHandler; db: PostgresJsDatabase; rpc: (cluster: Cluster) => Rpc; cfg: ReceiptConfig; budgetMs?: number;
};

export async function receiptRoutes(app: FastifyInstance, o: ReceiptRoutesOpts) {
  const { key, baseUrl, cluster } = o.cfg;
  const rt = routes.receipt;
  app.post(rt.path, { preHandler: o.jwtAuth }, async (req, reply) => {
    const body = rt.body.safeParse(req.body);
    if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body');
    if (!key) return fail(reply, 503, 'receipts_unavailable', 'receipts are not configured');
    const wallet = req.wallet!;
    const v = Uuid.safeParse(body.data.verdictId).success
      ? (await o.db.select({ hash: xrayVerdicts.hash }).from(xrayVerdicts).where(eq(xrayVerdicts.id, body.data.verdictId)).limit(1))[0] : undefined;
    if (!v) return fail(reply, 404, 'verdict_not_found', 'verdict not found');
    // an existing receipt of this (verdict, wallet) is found in the database, not by recomputing its hash (the key may have changed since)
    const mine = and(eq(receipts.verdictId, body.data.verdictId), eq(receipts.wallet, wallet))!;
    let rec = await load(o.db, mine);
    if (!rec) {
      await o.db.insert(receipts).values({ hash: receiptHash(key, v.hash, wallet), verdictId: body.data.verdictId, wallet }).onConflictDoNothing();
      rec = (await load(o.db, mine))!;
    }
    const hash = rec.hash;
    try {
      const rpc = o.rpc(cluster);
      const { value: blockhash } = await timedRpc(rpc.getLatestBlockhash(), o.budgetMs ?? RPC_BUDGET_MS);
      const memo = memoIx(receiptMemo(rec.verdictHash));
      return reply.send(rt.response.parse({
        hash, url: `${baseUrl}/r/${hash}`, payload: rec.payload, signature: signPayload(key, rec.payload),
        memo: { cluster, transactions: [{ purpose: 'receipt_memo', tx: unsignedV0(address(wallet), blockhash, [memo]), description: { key: 'tx.receipt_memo', params: {} }, refId: hash }] },
      }));
    } catch (e) {
      req.log.warn({ errName: (e as { name?: string }).name }, 'receipts: rpc failed');
      return fail(reply, 502, 'rpc_unavailable', 'could not read the chain');
    }
  });

  const page = (reply: Parameters<preHandlerAsyncHookHandler>[1], status: number, title: string, cache: string) =>
    reply.code(status).type('text/html; charset=utf-8').header('content-security-policy', CSP).header('cache-control', cache).header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer')
      .send(`<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`);
  // public, no auth. The signature is recomputed (ed25519 is deterministic), so the page needs the same key as the POST.
  app.get('/r/:hash', async (req, reply) => {
    const hash = (req.params as { hash: string }).hash;
    const rec = HASH.test(hash) ? await load(o.db, eq(receipts.hash, hash)) : null;
    if (!rec) return page(reply, 404, 'Receipt not found', 'no-store');
    if (!key) return page(reply, 503, 'Receipts are not configured', 'no-store');
    const html = renderReceipt({
      hash: rec.hash, cluster, publicKey: publicKeyOf(key), signature: signPayload(key, rec.payload), memoSignature: rec.memoSignature, payload: rec.payload,
      headlineParams: rec.headlineParams, facts: rec.facts,
    });
    // the page changes once, when the memo is recorded
    return reply.type('text/html; charset=utf-8').header('content-security-policy', CSP).header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer')
      .header('cache-control', rec.memoSignature ? 'public, max-age=31536000, immutable' : 'public, max-age=60').send(html);
  });
}
