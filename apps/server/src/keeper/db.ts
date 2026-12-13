import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';

export const KEEPER_LOCK_TIMEOUT_MS = 2_000; // waiting for an advisory lock
export const KEEPER_STATEMENT_TIMEOUT_MS = 5_000; // any statement of a keeper transaction

/** The one way keeper code opens a transaction: `SET LOCAL` timeouts, then an advisory lock on `lockKey`. */
export function keeperTx<T>(db: PostgresJsDatabase, lockKey: string, fn: (tx: Parameters<Parameters<PostgresJsDatabase['transaction']>[0]>[0]) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('lock_timeout', ${`${KEEPER_LOCK_TIMEOUT_MS}ms`}, true), set_config('statement_timeout', ${`${KEEPER_STATEMENT_TIMEOUT_MS}ms`}, true)`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
    return fn(tx);
  });
}

/** lock_not_available (55P03): another keeper holds the lock past the timeout. Drizzle may wrap the driver error. */
export const isLockTimeout = (e: unknown): boolean =>
  [e, (e as { cause?: unknown } | null)?.cause].some((x) => (x as { code?: string } | null)?.code === '55P03');
