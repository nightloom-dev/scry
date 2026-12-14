import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

const LOCK_KEY = 5_110_001; // arbitrary app-wide advisory lock id; the value is fixed so every replica takes the same lock (SPEC §5.11)
const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Applies pending migrations; concurrent api replicas serialize on a Postgres advisory lock. */
export async function runMigrations(url: string): Promise<void> {
  // separate single connection holds the lock; the migrator uses its own
  const lock = postgres(url, { max: 1, onnotice: () => {} });
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await lock`select pg_advisory_lock(${LOCK_KEY})`;
    await migrate(drizzle(sql), { migrationsFolder });
  } finally {
    await lock`select pg_advisory_unlock(${LOCK_KEY})`.catch(() => {});
    await Promise.all([lock.end(), sql.end()]);
  }
}
