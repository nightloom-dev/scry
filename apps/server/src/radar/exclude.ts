// SPEC 9.2 anti-abuse: the votes of the token's creator and of its insiders do not count. One rule for every reader of votes:
// the radar summary (X-Ray and GET /v1/radar/token), flag confirmation and the flags offered for tips.
// The rule reads the database only (`insider_sets`), so every reader gives the same numbers. The creator is also cut off at vote time.
import { inArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { CgClient } from '../cg/client.js';
import { within } from '../api/errors.js';
import { insiderSets } from '../db/schema.js';
import { addrOf, attrsOf } from '../xray/parse.js';
import { fastRequests } from '../xray/token.js';

/** Time the vote route gives the token-info read; past it the vote is accepted as usual. */
export const CREATOR_CHECK_MS = 1500;

/**
 * The voters whose votes on `mint` are excluded: the keys of `insider_sets.addresses` (`{ address: role }`, the creator is in it as 'dev';
 * an array of addresses is read too) plus `meta.creator`. No set = nobody. Database only: nothing is fetched.
 */
export async function excludedVoters(db: PostgresJsDatabase, mint: string): Promise<string[]> {
  return (await excludedVotersMany(db, [mint])).get(mint) ?? [];
}

/** The same rule for a list of mints in ONE query; a mint without a set is absent from the map. */
export async function excludedVotersMany(db: PostgresJsDatabase, mints: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!mints.length) return out;
  const rows = await db.select({ mint: insiderSets.mint, a: insiderSets.addresses, m: insiderSets.meta }).from(insiderSets).where(inArray(insiderSets.mint, mints));
  for (const row of rows) {
    const a = row.a as unknown;
    const keys = Array.isArray(a) ? a : a && typeof a === 'object' ? Object.keys(a) : [];
    const creator = (row.m as { creator?: unknown } | null | undefined)?.creator;
    out.set(row.mint, [...new Set([...keys, creator].filter((x): x is string => typeof x === 'string' && x !== ''))]);
  }
  return out;
}

/**
 * True when `wallet` is the creator (`developer_address`) of `mint` per the token info (CoinGecko, priority 1, usually a cache hit).
 * False when the info cannot be read within `ms`: the vote is then accepted as usual (a known limit).
 */
export async function isCreator(cg: CgClient | undefined, mint: string, wallet: string, ms = CREATOR_CHECK_MS): Promise<boolean> {
  if (!cg) return false;
  const [info] = fastRequests(mint);
  try { return addrOf(attrsOf((await within(cg.get<unknown>(info.path, info.query, { ttlSec: info.ttlSec, priority: 1 }), ms)).data)?.developer_address) === wallet; } catch { return false; }
}
