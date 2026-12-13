// Stores the public verdict of an X-Ray answer in `xray_verdicts` so a receipt can point at it (SPEC 9.3).
// What is stored and hashed is `body.verdict` without its `id`: the verdict every caller of the same data gets, the Crowd Radar
// fact (R19) included (the receipt must show the verdict the user saw). `personal`, `radar` and view recording are not part of it.
import { createHash } from 'node:crypto';
import type { XrayTokenResponse } from '@scry/shared';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyBaseLogger } from 'fastify';
import { within } from '../api/errors.js';
import { xrayVerdicts } from '../db/schema.js';
import { canonicalJson } from '../receipts/canonical.js';

/** A database slower than this keeps the old-style id: storing never holds the answer for long. */
export const STORE_BUDGET_MS = 1500;

/** One upsert by hash (one row per identical verdict); returns the answer with `verdict.id` = id of the row, or unchanged on a database error. */
export async function storeVerdict(db: PostgresJsDatabase | undefined, body: XrayTokenResponse, log: FastifyBaseLogger): Promise<XrayTokenResponse> {
  if (!db) return body;
  const { id, ...verdict } = body.verdict;
  void id;
  try {
    const hash = createHash('sha256').update(canonicalJson(verdict)).digest('hex');
    const [row] = await within(db.insert(xrayVerdicts)
      .values({ mint: verdict.mint, level: verdict.level, score: verdict.score, payload: verdict, hash, rulesVersion: verdict.rulesVersion })
      .onConflictDoUpdate({ target: xrayVerdicts.hash, set: { hash } }).returning({ id: xrayVerdicts.id }), STORE_BUDGET_MS);
    return row ? { ...body, verdict: { ...body.verdict, id: row.id } } : body;
  } catch (err) {
    log.warn({ errName: (err as { name?: string })?.name }, 'xray verdict not stored');
    return body;
  }
}
