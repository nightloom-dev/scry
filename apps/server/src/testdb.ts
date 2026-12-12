import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { runMigrations } from './db/migrate.js';

/**
 * One throwaway database per test file (generated SQL is qualified with "public", so a schema would not isolate it).
 * `drop()` closes `pg` and deletes the database.
 */
export async function createTestDb(baseUrl: string, opts: { migrate?: boolean; max?: number } = {}) {
  const name = `scry_test_${randomBytes(4).toString('hex')}`;
  const url = baseUrl.replace(/\/[^/?]+(\?|$)/, `/${name}$1`);
  const admin = postgres(baseUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  if (opts.migrate ?? true) await runMigrations(url);
  const pg = postgres(url, { max: opts.max ?? 4, onnotice: () => {} });
  return {
    name, url, pg,
    drop: async () => { await pg.end(); await admin.unsafe(`drop database ${name} with (force)`); await admin.end(); },
  };
}
