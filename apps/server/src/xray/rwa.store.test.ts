import { drizzle } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from '../testdb.js';
import { rwaMints } from '../db/schema.js';
import { drizzleRwaStore } from './rwa.store.js';
import { RWA_MINT } from './testkit.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;

describe.skipIf(!DB)('rwa_mints store (Postgres)', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => { db = await createTestDb(DB!, { max: 2 }); });
  afterAll(async () => { await db?.drop(); });
  const pg = () => db.pg;

  it('an empty table answers null and [], rows are found by mint and by asset id (case-insensitive)', async () => {
    const store = drizzleRwaStore(drizzle(pg()));
    expect([await store.byMint(RWA_MINT), await store.byAsset('nvidia')]).toEqual([null, []]);
    await drizzle(pg()).insert(rwaMints).values({ mint: RWA_MINT, rwaId: 'nvidia', issuerId: 'xstocks', symbol: 'NVDAx' });
    expect(await store.byMint(RWA_MINT)).toMatchObject({ mint: RWA_MINT, rwaId: 'nvidia', issuerId: 'xstocks', symbol: 'NVDAx' });
    expect((await store.byAsset('NVIDIA')).map((r) => r.mint)).toEqual([RWA_MINT]);
    expect(typeof (await store.byMint(RWA_MINT))!.updatedAt).toBe('string');
  });
});
