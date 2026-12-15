// Shields screen: positions + Guards into rows, the "Saved" / "Protected now" totals, the "Monitoring on" flag.
import type { Guard, Level, Verdict } from '@scry/shared';

import { canCancel } from './guard';
import type { Position } from './positions';

export type TokenInfo = { symbol: string; priceUsd: number | null; guardSupported?: boolean };

export type ShieldRow = {
  mint: string;
  amount: number | null;
  /** amount x price; null if there is no price or no position. */
  value: number | null;
  level: Level | null;
  score: number | null;
  guard: Guard | null;
  /** The verdict is still loading. */
  pending: boolean;
};

/** Without a heartbeat for over 60 s, monitoring counts as not working. */
export const HEARTBEAT_MAX_AGE_MS = 60_000;

/** "Monitoring on" only if the server sent a fresh heartbeat (null or bad -> not shown as on). */
export const monitoringOn = (heartbeatAt: string | null | undefined, now: number) => {
  const at = heartbeatAt ? Date.parse(heartbeatAt) : NaN;
  return Number.isFinite(at) && now - at <= HEARTBEAT_MAX_AGE_MS;
};

const valueOf = (amount: number, token?: TokenInfo) => (token?.priceUsd != null ? amount * token.priceUsd : null);

const LEVEL_RANK = { DANGER: 0, CAUTION: 1, CLEAN: 3 } as const;

/** Lower sorts higher: DANGER, CAUTION, loading, CLEAN, and last a Guard without a position (Executed/Cancelled). */
const riskRank = (r: ShieldRow) => (r.level ? LEVEL_RANK[r.level] : r.pending ? 2 : r.amount === null ? 4 : 2);

/** Sell: DANGER/CAUTION without a live on-chain Guard (CALL_ONLY is watch only, selling is possible). */
export const canSell = (r: Pick<ShieldRow, 'level' | 'guard'>) => (r.level === 'DANGER' || r.level === 'CAUTION') && !(r.guard && canCancel(r.guard));

/** Arm: like Sell, plus the token supports Guard and there is no Guard in ARMED/NEEDS_RESIGN/CALL_ONLY (otherwise the server refuses). */
export const canArm = (r: Pick<ShieldRow, 'level' | 'guard'>, guardSupported: boolean | undefined) =>
  canSell(r) && guardSupported === true && !(r.guard && (canCancel(r.guard) || r.guard.status === 'CALL_ONLY'));

/** Sort by risk: level, then unprotected first, then by value. Stable. */
export const sortByRisk = (rows: ShieldRow[]) =>
  rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => riskRank(a.r) - riskRank(b.r) || Number(canSell(b.r)) - Number(canSell(a.r)) || (b.r.value ?? 0) - (a.r.value ?? 0) || a.i - b.i)
    .map((x) => x.r);

/** A live Guard wins, then the fresher armedAt. Limitation: one Guard per mint in a row; with several, the main one is shown. */
function guardByMint(guards: Guard[]) {
  const by = new Map<string, Guard>();
  const rank = (g: Guard) => (canCancel(g) ? 1 : 0);
  for (const g of guards) {
    const cur = by.get(g.mint);
    if (!cur || rank(g) > rank(cur) || (rank(g) === rank(cur) && g.armedAt > cur.armedAt)) by.set(g.mint, g);
  }
  return by;
}

type In = {
  guards: Guard[];
  pending: Position[];
  rated: (Position & { verdict: Verdict })[];
  spam: Position[];
  tokens: Record<string, TokenInfo | undefined>;
  /** Positions are loaded: a Guard without a position then holds 0, otherwise the value is unknown. */
  loaded?: boolean;
};

/**
 * rows - positions with a verdict or a Guard (and a Guard without a position: Executed/Cancelled);
 * notRated - has a price but no verdict (Scan button); hidden - the rest (spam, no data).
 */
export function buildShields({ guards, pending, rated, spam, tokens, loaded = false }: In) {
  const guardOf = guardByMint(guards);
  const row = (p: Position, verdict?: Verdict, isPending = false): ShieldRow => ({
    mint: p.mint,
    amount: p.amount,
    value: valueOf(p.amount, tokens[p.mint]),
    level: verdict?.level ?? null,
    score: verdict?.score ?? null,
    guard: guardOf.get(p.mint) ?? null,
    pending: isPending,
  });
  const rows = [...pending.map((p) => row(p, undefined, true)), ...rated.map((p) => row(p, p.verdict))];
  const notRated: ShieldRow[] = [];
  const hidden: ShieldRow[] = [];
  for (const p of spam) {
    const r = row(p);
    if (r.guard) rows.push(r);
    else (r.value !== null && r.value > 0 ? notRated : hidden).push(r);
  }
  const held = new Set([...pending, ...rated, ...spam].map((p) => p.mint));
  for (const g of guardOf.values()) if (!held.has(g.mint)) rows.push({ mint: g.mint, amount: null, value: loaded ? 0 : null, level: null, score: null, guard: g, pending: false });
  return { rows: sortByRisk(rows), notRated, hidden };
}

/** Armed Guards (monitoring: "Monitoring on, N armed"). */
export const armedCount = (guards: Pick<Guard, 'status'>[]) => guards.filter((g) => g.status === 'ARMED').length;

/** "Saved" - the sum of known savedUsd. */
export const savedTotal = (guards: Pick<Guard, 'savedUsd'>[]) => guards.reduce((s, g) => s + (g.savedUsd ?? 0), 0);

/** "Protected now" - value of positions under a live Guard (no price - 0). */
export const protectedTotal = (rows: Pick<ShieldRow, 'value' | 'guard'>[]) => rows.reduce((s, r) => (r.guard && canCancel(r.guard) ? s + (r.value ?? 0) : s), 0);
