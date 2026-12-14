// Stores the public verdict of an X-Ray answer in `xray_verdicts` so a receipt can point at it (SPEC 9.3).
// What is stored and hashed is `body.verdict` without its `id`: the verdict every caller of the same data gets, the Crowd Radar
// fact (R19) included (the receipt must show the verdict the user saw). `personal`, `radar` and view recording are not part of it.
import { createHash } from 'node:crypto';
import { Level, type XrayTokenResponse } from '@scry/shared';
import { and, desc, gte, inArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyBaseLogger } from 'fastify';
import { within } from '../api/errors.js';
import { xrayVerdicts } from '../db/schema.js';
import { canonicalJson } from '../receipts/canonical.js';
import { errName } from '../api/log.js';

/** A database slower than this keeps the old-style id: storing never holds the answer for long. */
export const STORE_BUDGET_MS = 1500;

/** One upsert by hash (one row per identical verdict; a repeat moves `created_at` to now; insert and repeat both take the Node clock, the one the readers compare with, so the newest-level readers see it as fresh); returns the answer with `verdict.id` = id of the row, or unchanged on a database error. */
export async function storeVerdict(db: PostgresJsDatabase | undefined, body: XrayTokenResponse, log: FastifyBaseLogger): Promise<XrayTokenResponse> {
  if (!db) return body;
  const { id, ...verdict } = body.verdict;
  void id;
  try {
    const hash = createHash('sha256').update(canonicalJson(verdict)).digest('hex');
    const [row] = await within(db.insert(xrayVerdicts)
      .values({ mint: verdict.mint, level: verdict.level, score: verdict.score, payload: verdict, hash, rulesVersion: verdict.rulesVersion, createdAt: new Date() })
      .onConflictDoUpdate({ target: xrayVerdicts.hash, set: { createdAt: new Date() } }).returning({ id: xrayVerdicts.id }), STORE_BUDGET_MS);
    return row ? { ...body, verdict: { ...body.verdict, id: row.id } } : body;
  } catch (err) {
    log.warn({ errName: errName(err) }, 'xray verdict not stored');
    return body;
  }
}

/**
 * Level of the newest stored verdict of each mint, only when that verdict is not older than `maxAgeMs`: one query for all mints
 * (a mint without a fresh verdict is not in the map). Null when the read failed or was late.
 */
export async function recentLevels(db: PostgresJsDatabase, mints: string[], nowMs: number, maxAgeMs: number): Promise<Map<string, Level> | null> {
  if (!mints.length) return new Map();
  try {
    const rows = await within(db.selectDistinctOn([xrayVerdicts.mint], { mint: xrayVerdicts.mint, level: xrayVerdicts.level }).from(xrayVerdicts)
      .where(and(inArray(xrayVerdicts.mint, mints), gte(xrayVerdicts.createdAt, new Date(nowMs - maxAgeMs)))).orderBy(xrayVerdicts.mint, desc(xrayVerdicts.createdAt)), STORE_BUDGET_MS);
    return new Map(rows.flatMap((r) => { const l = Level.safeParse(r.level); return l.success ? [[r.mint, l.data] as const] : []; }));
  } catch { return null; }
}
