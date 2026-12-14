import type { Cluster } from '@scry/shared';
import { address, type Signature } from '@solana/kit';
import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { within } from '../api/errors.js';
import type { CgClient, Priority } from '../cg/client.js';
import { CG_TTL } from '../cg/ttl.js';
import { parsePool, priceAInBQ64 } from '../dex/damm-v2.js';
import { readGuardExecuted, type Idl } from '../guard/ix.js';
import type { Rpc } from '../rpc/client.js';
import { bytesOf } from '../trade/market.js';
import { keeperTx } from './db.js';

/** SPEC 7.6: computed at exit time (checkpoint 0), then recomputed after 5 min, 1 h and 24 h. */
export const SAVED_CHECKPOINTS_MS = [0, 5 * 60_000, 3_600_000, 86_400_000] as const;
export const SAVED_EXIT_PRIORITY: Priority = 2; // checkpoint 0, part of the exit answer
export const SAVED_BACKGROUND_PRIORITY: Priority = 3; // the recomputes are background work: shed first by the governor
export const SAVED_RPC_BUDGET_MS = 3_000;
export const BACKFILL_MAX_TRIES = 5; // per confirmed execution whose amounts could not be read from the transaction

export type SavedDeps = { db: PostgresJsDatabase; rpc: (cluster: Cluster) => Rpc; cg?: CgClient; idl?: Idl; now?: () => Date };

export type SavedRow = { incident_id: string; amount_in: string; amount_out: string; mint: string; cluster: Cluster; pool: string };

/** Pure: saved = proceeds in USD - the same token amount valued at the current price. */
export const savedUsd = (proceedsUsd: number, tokenAmount: number, priceUsd: number) => proceedsUsd - tokenAmount * priceUsd;

/** Saved USD now: CoinGecko on mainnet, else the pool spot in the quote currency (devnet has no CG price). Null = no price / not finite. */
export async function computeSaved(d: SavedDeps, r: SavedRow, priority: Priority): Promise<number | null> {
  if (!d.cg || !r.pool) return null;
  const rpc = d.rpc(r.cluster);
  const timed = <T,>(c: { send(): Promise<T> }) => within(c.send(), SAVED_RPC_BUDGET_MS);
  const pool = (await timed(rpc.getAccountInfo(address(r.pool), { encoding: 'base64' }))).value;
  if (!pool) return null;
  const st = parsePool(bytesOf(pool.data as unknown as [string, string]));
  const baseIsA = st.tokenAMint === r.mint;
  const quote = baseIsA ? st.tokenBMint : st.tokenAMint;
  const [mintAcc, quoteAcc] = (await timed(rpc.getMultipleAccounts([address(r.mint), quote], { encoding: 'base64' }))).value;
  if (!mintAcc || !quoteAcc) return null;
  const dec = (a: typeof mintAcc) => bytesOf(a.data as unknown as [string, string])[44]!;
  const prices = (await within(d.cg.get<{ data?: { attributes?: { token_prices?: Record<string, string | null> } } }>(
    `/onchain/simple/networks/solana/token_price/${quote},${r.mint}`, {}, { ttlSec: CG_TTL.tokenPrice, priority }), SAVED_RPC_BUDGET_MS)).data.data?.attributes?.token_prices ?? {};
  const num = (k: string) => (prices[k] != null && Number(prices[k]) > 0 ? Number(prices[k]) : null);
  const quoteUsd = num(quote);
  if (quoteUsd === null) return null;
  const [bd, qd] = [dec(mintAcc), dec(quoteAcc)];
  const aInB = Number(priceAInBQ64(st)) / 2 ** 64;
  const quotePerBaseAtom = baseIsA ? aInB : 1 / aInB;
  const tokens = Number(r.amount_in) / 10 ** bd;
  const tokenUsd = (r.cluster === 'mainnet' ? num(r.mint) : null) ?? quotePerBaseAtom * 10 ** (bd - qd) * quoteUsd;
  const v = savedUsd((Number(r.amount_out) / 10 ** qd) * quoteUsd, tokens, tokenUsd);
  return Number.isFinite(v) ? v : null; // negative is valid (sold under the current price)
}

/** Stores the value on the incident and records the checkpoint once: false when this checkpoint is already recorded for the incident. */
export async function recordSaved(db: PostgresJsDatabase, incidentId: string, checkpoint: number, v: number): Promise<boolean> {
  return keeperTx(db, `saved:${incidentId}:${checkpoint}`, async (tx) => {
    const done = await tx.execute(sql`
      with ins as (
        insert into audit_log (action, data)
        select 'keeper.saved', ${JSON.stringify({ incidentId, checkpoint, usd: v.toFixed(2) })}::jsonb
        where not exists (select 1 from audit_log where action = 'keeper.saved' and data->>'incidentId' = ${incidentId} and (data->>'checkpoint')::int = ${checkpoint})
        returning 1)
      update incidents set saved_usd_est = ${v.toFixed(2)} where id = ${incidentId}::uuid and exists (select 1 from ins) returning id`);
    return done.length > 0;
  });
}

/** Confirmed executions whose amounts were unreadable at confirmation: read the `GuardExecuted` event now, a bounded number of times. */
async function backfillAmounts(d: SavedDeps): Promise<void> {
  if (!d.idl) return;
  const rows = (await d.db.execute(sql`
    select e.id, e.signature, w.cluster,
      (select count(*) from audit_log b where b.action = 'keeper.backfill' and b.data->>'signature' = e.signature)::int as tries
    from executions e join watches w on w.id = e.watch_id
    where e.status = 'confirmed' and (e.amount_in is null or e.amount_out is null)`)) as unknown as { id: string; signature: string; cluster: Cluster; tries: number }[];
  for (const r of rows) {
    if (r.tries >= BACKFILL_MAX_TRIES) continue;
    await d.db.execute(sql`insert into audit_log (action, data) values ('keeper.backfill', ${JSON.stringify({ signature: r.signature })}::jsonb)`);
    try {
      const t = await within(d.rpc(r.cluster).getTransaction(r.signature as Signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).send(), SAVED_RPC_BUDGET_MS);
      const ev = t?.meta?.logMessages ? readGuardExecuted(d.idl, t.meta.logMessages) : null;
      if (ev) await d.db.execute(sql`update executions set amount_in = ${ev.amountIn.toString()}::bigint, amount_out = ${ev.amountOut.toString()}::bigint where id = ${r.id}::uuid`);
    } catch { /* counted; retried until BACKFILL_MAX_TRIES */ }
  }
}

/** A checkpoint whose price is missing is tried again no sooner than this (about 1500 CoinGecko calls per exit otherwise). */
export const SAVED_NO_PRICE_RETRY_MS = 15 * 60_000;
/** Last miss per `incident:checkpoint`, in this process only: a restart or a new leader simply tries once more. */
const missed = new Map<string, number>();
export const savedMissedCount = () => missed.size;

/**
 * Worker-loop entry (the worker runs it about once a minute, SAVED_INTERVAL_MS). First backfills unreadable amounts, then for every
 * confirmed auto-exit of the last 24 h computes the latest due checkpoint that is not yet recorded. Returns the number of
 * incidents updated. A price outage or a non-finite value skips the row until the next tick.
 */
export async function refreshSaved(d: SavedDeps): Promise<number> {
  await backfillAmounts(d).catch(() => {});
  if (!d.cg) return 0;
  const now = (d.now ?? (() => new Date()))();
  const rows = (await d.db.execute(sql`
    select i.id as incident_id, e.amount_in::text, e.amount_out::text, w.mint, w.cluster, w.pool, a.ts as sent_at,
      coalesce((select max((s.data->>'checkpoint')::int) from audit_log s where s.action = 'keeper.saved' and s.data->>'incidentId' = i.id::text), -1) as done
    from incidents i
      join executions e on e.incident_id = i.id and e.status = 'confirmed' and e.amount_in is not null and e.amount_out is not null
      join watches w on w.id = e.watch_id
      join audit_log a on a.action = 'keeper.send' and a.data->>'signature' = e.signature
    where a.ts > ${new Date(now.getTime() - SAVED_CHECKPOINTS_MS[3] - 3_600_000).toISOString()}::timestamptz`)) as unknown as (SavedRow & { done: number; sent_at: string })[];
  const inWindow = new Set(rows.map((r) => r.incident_id));
  for (const k of missed.keys()) if (!inWindow.has(k.slice(0, k.indexOf(':')))) missed.delete(k); // left the 25 h window: never asked again
  let n = 0;
  for (const r of rows) {
    const age = now.getTime() - new Date(r.sent_at).getTime();
    const due = SAVED_CHECKPOINTS_MS.reduce((acc, at, i) => (age >= at ? i : acc), -1);
    if (due <= r.done) continue;
    const key = `${r.incident_id}:${due}`;
    const missedAt = missed.get(key);
    if (missedAt !== undefined && now.getTime() - missedAt < SAVED_NO_PRICE_RETRY_MS) continue;
    try {
      const v = await computeSaved(d, r, due === 0 ? SAVED_EXIT_PRIORITY : SAVED_BACKGROUND_PRIORITY);
      if (v === null) { missed.set(key, now.getTime()); continue; }
      missed.delete(key);
      if (await recordSaved(d.db, r.incident_id, due, v)) n++;
    } catch { missed.set(key, now.getTime()); /* RPC or price outage: retried after SAVED_NO_PRICE_RETRY_MS */ }
  }
  return n;
}
