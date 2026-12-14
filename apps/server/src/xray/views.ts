// X-Ray view recording (SPEC 9.2 "checked by Seeker owners"): one `xray_views` row per (viewer key, mint, clock hour).
// The row is a viewer-hour, not a request: the primary key makes a caller who refreshes a card count once per hour.
// The write happens after the answer, is never awaited by the route, never calls RPC and never fails or delays it.
import { createHash } from 'node:crypto';
import { INSTALL_HEADER } from '@scry/shared';
import { eq, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { FastifyRequest } from 'fastify';
import { sgtClaims, xrayViews } from '../db/schema.js';
import { SGT_RECHECK_MS, UNWEIGHTED_PREFIX } from '../radar/config.js';
import { errName } from '../api/log.js';

/** Unfinished view writes allowed in the process at once; above it a view is dropped (a debug log), never queued. */
export const MAX_PENDING_VIEWS = 50;

export type ViewDeps = {
  db: PostgresJsDatabase;
  /** The wallet of a valid session JWT on the request, else null (the X-Ray routes themselves only need an install token). */
  wallet: (req: FastifyRequest) => Promise<string | null>;
  now?: () => number;
};

/**
 * The key a view is stored under: the SGT mint of the session wallet's claim when the claim is fresh (a `dev:` mint stays as it is);
 * a wallet without a claim, or whose claim is older than SGT_RECHECK_MS (it is not re-checked here: no RPC), under UNWEIGHTED_PREFIX + wallet;
 * a caller with no session under UNWEIGHTED_PREFIX + a hash of the install token (the token itself is never stored).
 * Every non-SGT key contains ':' and so never reaches a public count.
 */
export async function viewKey(d: ViewDeps, req: FastifyRequest): Promise<string | null> {
  const wallet = await d.wallet(req);
  if (wallet) {
    const [claim] = await d.db.select().from(sgtClaims).where(eq(sgtClaims.wallet, wallet)).orderBy(sgtClaims.sgtMint).limit(1);
    return claim && (d.now?.() ?? Date.now()) - claim.verifiedAt.getTime() <= SGT_RECHECK_MS ? claim.sgtMint : `${UNWEIGHTED_PREFIX}${wallet}`;
  }
  const t = req.headers[INSTALL_HEADER];
  return typeof t === 'string' && t ? `${UNWEIGHTED_PREFIX}install:${createHash('sha256').update(t).digest('hex').slice(0, 32)}` : null;
}

export function createViewRecorder(d: ViewDeps, cap: number = MAX_PENDING_VIEWS) {
  const pending = new Set<Promise<void>>();
  return {
    /** Fire and forget; call after the reply was sent. Errors are logged at warn; over the cap the view is dropped. */
    record(req: FastifyRequest, mint: string): void {
      if (pending.size >= cap) { req.log.debug({ cap }, 'xray view dropped: too many unfinished writes'); return; }
      const p: Promise<void> = (async () => {
        const key = await viewKey(d, req);
        if (!key) return;
        await d.db.insert(xrayViews).values({ sgtMint: key, mint, hourBucket: sql`date_trunc('hour', now())` as unknown as Date }).onConflictDoNothing();
      })().catch((err: unknown) => req.log.warn({ errName: errName(err) }, 'xray view not recorded')).finally(() => { pending.delete(p); });
      pending.add(p);
    },
    /** Unfinished writes now. */
    size: () => pending.size,
    /** Resolves when every started write has finished (tests, graceful shutdown). */
    idle: async () => { await Promise.all([...pending]); },
  };
}
export type ViewRecorder = ReturnType<typeof createViewRecorder>;
