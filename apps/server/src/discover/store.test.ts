import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb } from '../testdb.js';
import { pgStore } from './store.js';

const DB = process.env.SCRY_TEST_DATABASE_URL;

describe.skipIf(!DB)('pgStore (Postgres)', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>;
  let pg: postgres.Sql;
  beforeAll(async () => { db = await createTestDb(DB!); pg = db.pg; });
  afterAll(async () => { await db.drop(); });

  it('empty tables give empty lists', async () => {
    const s = pgStore(drizzle(pg));
    expect(await s.radar(new Date(0), 20)).toEqual([]);
  });

  it('synthetic keys (dev:, unweighted:) never count; radar sums checks and votes per mint since the cut-off', async () => {
    const s = pgStore(drizzle(pg));
    await pg`insert into xray_views (sgt_mint, mint, hour_bucket) values ('s1', 'm1', now()), ('s2', 'm1', now()), ('s1', 'm2', now()), ('s1', 'old', now() - interval '5 hours')`;
    await pg`insert into votes (sgt_mint, mint, label, wallet) values ('s1', 'm2', 'danger', 'w1'), ('s2', 'm2', 'safe', 'w2')`;
    await pg`insert into xray_views (sgt_mint, mint, hour_bucket) values ('dev:x', 'm3', now()), ('dev:x', 'm1', now())`;
    await pg`insert into votes (sgt_mint, mint, label, wallet) values ('dev:x', 'm3', 'danger', 'w3'), ('dev:y', 'm1', 'safe', 'w4')`;
    // unweighted votes and views under a synthetic key must not put a mint into the ranking or change counts
    await pg`insert into votes (sgt_mint, mint, label, wallet) values ('unweighted:w5', 'm4', 'danger', 'w5'), ('unweighted:w6', 'm2', 'safe', 'w6')`;
    await pg`insert into xray_views (sgt_mint, mint, hour_bucket) values ('unweighted:w5', 'm4', now()), ('unweighted:w6', 'm1', now())`;
    const since = new Date(Date.now() - 3_600_000);
    expect(await s.radar(since, 20)).toEqual([{ mint: 'm2', checks: 1, votes: 2 }, { mint: 'm1', checks: 2, votes: 0 }]);
    expect(await s.radar(since, 1)).toHaveLength(1);
  });
});
