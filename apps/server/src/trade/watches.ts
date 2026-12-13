import { and, desc, eq, isNull, notInArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { executions, incidents, watches } from '../db/schema.js';

/** A watch in one of these states is over (SPEC §10); everything else is live. */
export const FINISHED = ['EXECUTED', 'CANCELLED'] as const;
export type Watch = typeof watches.$inferSelect;
/** The database or a transaction of it. */
export type Db = Pick<PostgresJsDatabase, 'select' | 'update' | 'insert' | 'transaction'>;

/** The newest watch of a Guard address for the wallet; `active` leaves out finished rows. */
export const rowOf = async (db: Db, wallet: string, guardId: string, active: boolean): Promise<Watch | undefined> =>
  (await db.select().from(watches).where(and(eq(watches.guardPda, guardId), eq(watches.wallet, wallet), active ? notInArray(watches.status, [...FINISHED]) : undefined)).orderBy(desc(watches.armedAt)).limit(1))[0];

/**
 * The chain says the Guard account is gone (confirmed cancel, or an exit that carried one): the watch is CANCELLED, unless the
 * Guard ran. An executed Guard is closed by the program too, and that must never be rewritten as a cancel.
 */
export async function cancelIfClosed(db: Db, row: Watch, accountPresent: boolean, at: Date = new Date()): Promise<void> {
  if (accountPresent) return;
  const ran = row.status === 'EXECUTED' || (await db.select({ id: executions.id }).from(executions).where(and(eq(executions.watchId, row.id), eq(executions.status, 'confirmed'))).limit(1)).length > 0; // sent/failed keeper rows did not run the Guard
  if (ran) return;
  // the one place a watch is moved to CANCELLED: its open incident closes in the same transaction (watches before incidents). An execution in flight is not touched: the keeper's finalize follows.
  await db.transaction(async (tx) => {
    await tx.update(watches).set({ status: 'CANCELLED' }).where(and(eq(watches.id, row.id), notInArray(watches.status, [...FINISHED])));
    await tx.update(incidents).set({ resolvedAt: at }).where(and(eq(incidents.watchId, row.id), isNull(incidents.resolvedAt)));
  });
}
