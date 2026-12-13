import type { z } from 'zod';
import { Level, type PinMessage } from '@scry/shared';
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { incidents, watches, xrayVerdicts } from '../db/schema.js';
import { PINS_VERDICT_MAX_AGE_MS } from './config.js';

/**
 * The bubble status of each mint: the level of its newest X-Ray verdict from the last hour (null = none) and the highest level among
 * the open incidents of this wallet on it (0 = none; the same visibility as `GET /v1/incidents`: the wallet's own watches).
 * No CoinGecko call. ponytail: one query pair per socket every 5 s; one shared query for all sockets if the number of bubbles grows.
 */
export async function readPins(db: PostgresJsDatabase, wallet: string, mints: string[], now: number): Promise<z.infer<typeof PinMessage>[]> {
  const [verdicts, open] = await Promise.all([
    db.selectDistinctOn([xrayVerdicts.mint], { mint: xrayVerdicts.mint, level: xrayVerdicts.level }).from(xrayVerdicts)
      .where(and(inArray(xrayVerdicts.mint, mints), gte(xrayVerdicts.createdAt, new Date(now - PINS_VERDICT_MAX_AGE_MS))))
      .orderBy(xrayVerdicts.mint, sql`${xrayVerdicts.createdAt} desc`),
    db.select({ mint: watches.mint, level: sql<number>`max((${incidents.level})::int)` }).from(incidents)
      .innerJoin(watches, eq(watches.id, incidents.watchId))
      .where(and(eq(watches.wallet, wallet), inArray(watches.mint, mints), isNull(incidents.resolvedAt))).groupBy(watches.mint),
  ]);
  const level = new Map(verdicts.map((v) => [v.mint, Level.safeParse(v.level).data ?? null]));
  const inc = new Map(open.map((o) => [o.mint, Math.min(3, Math.max(0, Number(o.level)))]));
  return mints.map((mint) => ({ type: 'pin' as const, mint, level: level.get(mint) ?? null, incidentLevel: inc.get(mint) ?? 0 }));
}
