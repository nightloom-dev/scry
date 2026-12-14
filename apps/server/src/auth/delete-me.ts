import { createHash } from 'node:crypto';
import { Cluster } from '@scry/shared';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import {
  auditLog, devices, drills, entitlements, executions, incidentEvents, incidents, installs, receipts, sessions, sgtClaims,
  skrPayments, tips, users, votes, watches, xrayViews,
} from '../db/schema.js';
import { UNWEIGHTED_PREFIX } from '../radar/config.js';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Redis key that makes the access tokens of a deleted wallet fail (value: deletion time in unix seconds). Hashed: no wallet in Redis. */
export const deletedKey = (pre: string, wallet: string) => `${pre}deleted:${sha256(wallet)}`;

/**
 * What `drills.wallet` becomes when the account is deleted: not an address, the same for the same wallet. The rows stay (the setup limits, the
 * faucet drip and the 24 h pool cleanup must survive a delete and re-create), and no wallet can ever match them.
 */
export const deletedDrillWallet = (wallet: string) => `deleted:${sha256(wallet)}`;

/** Placeholder for the recipient side of tips from other wallets (their rows stay, the deleted wallet leaves them). */
export const DELETED_WALLET = 'deleted';

/**
 * DELETE /v1/me (SPEC 11.3): everything tied to `wallet`, one transaction (FK order); returns the SGT mints it held.
 * Idempotent. The chain is never touched: an armed Guard stays on chain and is the user's to cancel.
 */
export async function deleteWallet(db: PostgresJsDatabase, wallet: string): Promise<string[]> {
  return db.transaction(async (tx) => {
    // Locks first, in the keeper's `finalize` order: the wallet's executions, its watches, its incidents (every writer that takes more than one of
    // them takes them in this order; `settleExit` takes the incident alone, unless the Guard is gone: then watches, incidents). A writer of an
    // incident event (a signal, the ring, the acknowledge, `settleExit`) holds the incident row until it commits, so the deletes below never
    // see a half-written event (FK 23503), and one that starts later finds no watch or no incident. Not covered: an execution claimed after the
    // first statement (see the module note).
    const mine = tx.select({ id: watches.id }).from(watches).where(eq(watches.wallet, wallet));
    await tx.select({ id: executions.id }).from(executions).where(inArray(executions.watchId, mine)).orderBy(executions.id).for('update');
    await tx.select({ id: watches.id }).from(watches).where(eq(watches.wallet, wallet)).orderBy(watches.id).for('update');
    await tx.select({ id: incidents.id }).from(incidents).where(inArray(incidents.watchId, mine)).orderBy(incidents.id).for('update');
    const claimed = (await tx.select({ m: sgtClaims.sgtMint }).from(sgtClaims).where(eq(sgtClaims.wallet, wallet))).map((r) => r.m);
    const ws = tx.select({ id: watches.id }).from(watches).where(eq(watches.wallet, wallet));
    const inc = tx.select({ id: incidents.id }).from(incidents).where(inArray(incidents.watchId, ws));
    // audit rows written without a wallet (keeper.saved, keeper.backfill) are found by the incident id / exit signature they carry
    const incIds = (await tx.select({ id: incidents.id }).from(incidents).where(inArray(incidents.watchId, ws))).map((r) => r.id);
    const sigs = (await tx.select({ s: executions.signature }).from(executions).where(inArray(executions.watchId, ws))).map((r) => r.s);
    const by = [eq(auditLog.wallet, wallet),
      ...(incIds.length ? [inArray(sql`${auditLog.data}->>'incidentId'`, incIds)] : []),
      ...(sigs.length ? [inArray(sql`${auditLog.data}->>'signature'`, sigs)] : [])];
    // the rows stay as a log of actions; their data (guard ids, pools) is derived from the wallet, so it goes too
    await tx.update(auditLog).set({ wallet: null, data: null }).where(or(...by));
    await tx.delete(executions).where(inArray(executions.watchId, ws));
    await tx.delete(incidentEvents).where(inArray(incidentEvents.incidentId, inc));
    await tx.delete(incidents).where(inArray(incidents.watchId, ws));
    await tx.delete(watches).where(eq(watches.wallet, wallet));
    // devices reach a wallet through its installs (devices.wallet is rarely set); the install stays, signed out
    await tx.delete(devices).where(or(eq(devices.wallet, wallet),
      inArray(devices.installToken, tx.select({ t: installs.installToken }).from(installs).where(eq(installs.wallet, wallet)))));
    await tx.update(installs).set({ wallet: null }).where(eq(installs.wallet, wallet));
    await tx.delete(sessions).where(eq(sessions.wallet, wallet));
    await tx.delete(xrayViews).where(inArray(xrayViews.sgtMint, [UNWEIGHTED_PREFIX + wallet, ...claimed]));
    await tx.delete(votes).where(eq(votes.wallet, wallet)); // real-SGT rows and `unweighted:<wallet>` rows alike
    await tx.delete(sgtClaims).where(eq(sgtClaims.wallet, wallet));
    // tip rows are also the other user's record: the deleted wallet leaves them
    await tx.update(tips).set({ fromWallet: DELETED_WALLET }).where(eq(tips.fromWallet, wallet));
    await tx.update(tips).set({ toWallet: DELETED_WALLET }).where(eq(tips.toWallet, wallet));
    // a tip between two deleted wallets is an ownerless row with an on-chain signature: it goes
    await tx.delete(tips).where(and(eq(tips.fromWallet, DELETED_WALLET), eq(tips.toWallet, DELETED_WALLET)));
    await tx.delete(receipts).where(eq(receipts.wallet, wallet));
    // drills stay for the limits, the drip and the pool cleanup (status untouched: a ready or running drill keeps counting as a full one); a row waiting for the worker is failed so nobody sets it up
    await tx.update(drills).set({ wallet: deletedDrillWallet(wallet), status: sql`case when ${drills.status} in ('requested', 'setting_up') then 'failed' else ${drills.status} end` }).where(eq(drills.wallet, wallet));
    await tx.delete(skrPayments).where(eq(skrPayments.wallet, wallet));
    await tx.delete(entitlements).where(eq(entitlements.wallet, wallet));
    await tx.delete(users).where(eq(users.wallet, wallet));
    return claimed;
  });
}

/** Redis rate-limit keys that carry the wallet (votes, SKR tips) or its SGT mints. */
export const voteLimitKeys = (pre: string, wallet: string, mints: string[]) =>
  [`${pre}rl:tip:${wallet}`, ...[UNWEIGHTED_PREFIX + wallet, ...mints].map((k) => `${pre}rl:vote:${k}`)];

/** Quote-limit keys of a wallet (trade/routes.ts: per cluster, hour and minute windows). */
export const quoteLimitKeys = (pre: string, wallet: string) =>
  Cluster.options.flatMap((c) => [`${pre}rl:quote:${c}:${wallet}`, `${pre}rl:quote-min:${c}:${wallet}`, `${pre}rl:quote-cg:${c}:${wallet}`]);
