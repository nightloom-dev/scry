// SKR (SPEC 9.5): GET /v1/skr/status, POST /v1/skr/tip/prepare and the tip check behind POST /v1/tx/confirm (purpose `tip`).
// The server never signs: it builds an unsigned transfer_checked + memo and, once the client reports the signature,
// reads the transaction from the chain and records the tip only if it is exactly what was prepared.
import { Address as AddressSchema, routes, type Cluster } from '@scry/shared';
import { address, AccountRole, type Address, type Instruction, type Signature } from '@solana/kit';
import { and, eq, notLike } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyInstance, FastifyReply, preHandlerAsyncHookHandler, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { fail } from '../api/errors.js';
import { hourlyHit } from '../api/rate-limit.js';
import { tips, votes } from '../db/schema.js';
import { SYNTHETIC_SGT_KEY_LIKE } from '../radar/config.js';
import { excludedVoters } from '../radar/exclude.js';
import { RPC_BUDGET_MS, timedRpc, type Rpc } from '../rpc/client.js';
import { amountAt64, bytesOf } from '../trade/market.js';
import { ata, createAtaIdempotent, u64le, unsignedV0 } from '../trade/tx.js';

export type SkrConfig = { mint: string; cluster: Cluster; premiumMin?: number };

export const TIP_AMOUNTS = [10, 50, 100] as const;
export const TIP_PREPARES_PER_HOUR = 60;
export const MEMO_PROGRAM = address('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
/** SPEC 9.5 tiers. */
export const LIMITS = {
  free: { deepXrayPerDay: 20, guards: 1, watches: 3 },
  premium: { deepXrayPerDay: null, guards: 20, watches: 50 },
} as const;

/** One Memo Program instruction with `text` (tips and receipts). */
export const memoIx = (text: string): Instruction => ({ programAddress: MEMO_PROGRAM, data: new TextEncoder().encode(text) });

export const tipMemo = (flagId: string) => `scry:tip:${flagId}`;

type Timed = <T>(call: { send(): Promise<T> }) => Promise<T>;
const timedBy = (ms: number): Timed => (call) => timedRpc(call, ms);

/** Decimals and token program of the SKR mint, read from the chain. */
async function mintInfo(rpc: Rpc, mint: string, timed: Timed) {
  const a = (await timed(rpc.getAccountInfo(address(mint), { encoding: 'base64' }))).value;
  if (!a) throw new TypeError('SKR mint account not found'); // TypeError: tx/confirm maps it to 502 like a failed read;
  return { decimals: bytesOf(a.data as unknown as [string, string])[44]!, program: a.owner as Address };
}

/** The flag (vote) of a real SGT holder. Confirmed means `confirmedAt` set, which a changed label clears, so a confirmed flag is a danger flag. "Real": SYNTHETIC_SGT_KEY_LIKE. */
async function flagOf(db: PostgresJsDatabase, flagId: string) {
  const f = (await db.select({ author: votes.wallet, confirmedAt: votes.confirmedAt, mint: votes.mint }).from(votes)
    .where(and(eq(votes.id, flagId), notLike(votes.sgtMint, SYNTHETIC_SGT_KEY_LIKE))).limit(1))[0];
  // SPEC 9.2: the flag of the token's creator or of an insider does not count: it is not a flag (same answer as an unknown id)
  return f && (await excludedVoters(db, f.mint)).includes(f.author) ? undefined : f;
}

type Refusal = { status: number; code: string; message: string };
/** Prepare needs a confirmed flag; the tip check does not (the author may change the vote after the SKR moved). Both: the flag exists, is not the caller's, its author is known. */
async function tippableFlag(db: PostgresJsDatabase, flagId: string, wallet: string, needConfirmed: boolean): Promise<{ author: string } | Refusal> {
  const f = await flagOf(db, flagId);
  if (!f) return { status: 404, code: 'flag_not_found', message: 'flag not found' };
  if (needConfirmed && !f.confirmedAt) return { status: 409, code: 'flag_not_confirmed', message: 'the flag is not confirmed yet' };
  if (f.author === wallet) return { status: 403, code: 'own_flag', message: 'you cannot tip your own flag' };
  if (!AddressSchema.safeParse(f.author).success) return { status: 409, code: 'author_unknown', message: 'the flag author has no known wallet' };
  return { author: f.author };
}
const refused = (x: { author: string } | Refusal): x is Refusal => 'code' in x;

type ParsedIx = { program?: string; programId?: string; parsed?: { type?: string; info?: Record<string, unknown> } | string };

/**
 * Tip check (after the signature confirmed). null = recorded (or already recorded); `'pending'` = the node does not serve the
 * transaction yet; a Refusal = it is not the prepared tip and nothing was written. Top-level instructions only: a transfer
 * hidden in a CPI does not count.
 */
export async function confirmTip(
  d: { db: PostgresJsDatabase; rpc: Rpc; cfg: SkrConfig; budgetMs?: number; timed?: Timed },
  wallet: string, signature: string, flagId: string,
): Promise<null | 'pending' | Refusal> {
  const timed = d.timed ?? timedBy(d.budgetMs ?? RPC_BUDGET_MS);
  const flag = await tippableFlag(d.db, flagId, wallet, false);
  if (refused(flag)) return flag;
  const { decimals, program } = await mintInfo(d.rpc, d.cfg.mint, timed);
  const tx = await timed(d.rpc.getTransaction(signature as Signature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }));
  if (!tx) return 'pending';
  const bad = (message: string): Refusal => ({ status: 409, code: 'tip_mismatch', message });
  if (tx.meta?.err) return bad('the transaction failed');
  const ixs = tx.transaction.message.instructions as unknown as ParsedIx[];
  const transfers = ixs.filter((i) => (i.program === 'spl-token' || i.program === 'spl-token-2022') && typeof i.parsed === 'object' && /^transfer/.test(i.parsed.type ?? ''));
  const memos = ixs.filter((i) => i.program === 'spl-memo');
  const t = transfers[0];
  if (transfers.length !== 1 || t!.parsed === undefined || typeof t!.parsed === 'string' || t!.parsed.type !== 'transferChecked' || t!.programId !== program) return bad('expected exactly one transfer_checked of the SKR mint');
  const info = t!.parsed.info ?? {};
  const atoms = BigInt((info.tokenAmount as { amount?: string } | undefined)?.amount ?? -1);
  if (info.mint !== d.cfg.mint) return bad('wrong mint');
  if (info.authority !== wallet || info.source !== await ata(address(wallet), address(d.cfg.mint), program)) return bad('the source is not the caller');
  if (info.destination !== await ata(address(flag.author), address(d.cfg.mint), program)) return bad('wrong destination');
  const amount = TIP_AMOUNTS.find((a) => BigInt(a) * 10n ** BigInt(decimals) === atoms);
  if (!amount) return bad('wrong amount');
  if (memos.length !== 1 || memos[0]!.parsed !== tipMemo(flagId)) return bad('missing or wrong memo');
  await d.db.insert(tips).values({ signature, voteRef: flagId, fromWallet: wallet, toWallet: flag.author, amount: atoms }).onConflictDoNothing();
  return null;
}

export type SkrRoutesOpts = {
  jwtAuth: preHandlerAsyncHookHandler;
  resolveSgt: (wallet: string, log: FastifyRequest['log']) => Promise<{ ok: true; mint: string | null } | { ok: false }>;
  db: PostgresJsDatabase; redis: Redis; keyPrefix?: string; // not `prefix`: Fastify would take it as the URL prefix
  rpc: (cluster: Cluster) => Rpc;
  cfg?: SkrConfig;
  budgetMs?: number;
};

export async function skrRoutes(app: FastifyInstance, o: SkrRoutesOpts) {
  const timed = timedBy(o.budgetMs ?? RPC_BUDGET_MS);
  const unavailable = (reply: FastifyReply) => fail(reply, 503, 'skr_unavailable', 'SKR is not configured');
  const rpcDown = (req: FastifyRequest, reply: FastifyReply, e: unknown) => {
    req.log.warn({ errName: (e as { name?: string }).name }, 'skr: rpc failed');
    return fail(reply, 502, 'rpc_unavailable', 'could not read the chain');
  };

  const st = routes.skrStatus;
  app.get(st.path, { preHandler: o.jwtAuth }, async (req, reply) => {
    if (!o.cfg) return unavailable(reply);
    const wallet = req.wallet!;
    const sgt = await o.resolveSgt(wallet, req.log);
    if (!sgt.ok) return fail(reply, 503, 'rpc_unavailable', 'could not read SGT mints');
    try {
      const rpc = o.rpc(o.cfg.cluster);
      const { decimals, program } = await mintInfo(rpc, o.cfg.mint, timed);
      const acc = (await timed(rpc.getAccountInfo(await ata(address(wallet), address(o.cfg.mint), program), { encoding: 'base64' }))).value;
      const balance = acc ? amountAt64(bytesOf(acc.data as unknown as [string, string])) : 0n;
      // 'paid' needs the purchase flow (not built yet); the stake is not decoded (SPEC 9.5: no IDL), so `staked` is null
      const reason = sgt.mint !== null ? 'sgt' : o.cfg.premiumMin !== undefined && balance >= BigInt(Math.round(o.cfg.premiumMin * 10 ** decimals)) ? 'skr' : null;
      return reply.send(st.response.parse({
        balance: balance.toString(), decimals, staked: null, tier: reason ? 'premium' : 'free', premiumReason: reason, limits: LIMITS[reason ? 'premium' : 'free'],
      }));
    } catch (e) {
      return rpcDown(req, reply, e);
    }
  });

  const tp = routes.skrTipPrepare;
  app.post(tp.path, { preHandler: o.jwtAuth }, async (req, reply) => {
    const body = tp.body.safeParse(req.body);
    if (!body.success) return fail(reply, 400, 'bad_request', 'invalid body; amount must be 10, 50 or 100');
    if (!o.cfg) return unavailable(reply);
    const wallet = req.wallet!;
    if (await hourlyHit(o.redis, `${o.keyPrefix ?? 'scry:'}rl:tip:${wallet}`) > TIP_PREPARES_PER_HOUR) return fail(reply, 429, 'rate_limited', 'too many tips');
    const flag = await tippableFlag(o.db, body.data.flagId, wallet, true);
    if (refused(flag)) return fail(reply, flag.status, flag.code, flag.message);
    try {
      const rpc = o.rpc(o.cfg.cluster);
      const { decimals, program } = await mintInfo(rpc, o.cfg.mint, timed);
      const from = address(wallet), to = address(flag.author), mint = address(o.cfg.mint);
      const [source, dest] = [await ata(from, mint, program), await ata(to, mint, program)];
      const { value: blockhash } = await timed(rpc.getLatestBlockhash());
      const ixs: Instruction[] = [
        createAtaIdempotent(from, dest, to, mint, program), // the author may not hold SKR yet; the tipper pays the rent
        { // transfer_checked: accounts source, mint, destination, owner; data 12, amount u64, decimals
          programAddress: program,
          accounts: [{ address: source, role: AccountRole.WRITABLE }, { address: mint, role: AccountRole.READONLY }, { address: dest, role: AccountRole.WRITABLE }, { address: from, role: AccountRole.READONLY_SIGNER }],
          data: new Uint8Array([12, ...u64le(BigInt(body.data.amount) * 10n ** BigInt(decimals)), decimals]),
        },
        memoIx(tipMemo(body.data.flagId)),
      ];
      return reply.send(tp.response.parse({
        bundle: { cluster: o.cfg.cluster, transactions: [{ purpose: 'tip', tx: unsignedV0(from, blockhash, ixs), description: { key: 'tx.tip', params: { amount: body.data.amount } }, refId: body.data.flagId }] },
        orderId: null,
      }));
    } catch (e) {
      return rpcDown(req, reply, e);
    }
  });
}
