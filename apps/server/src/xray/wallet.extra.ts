// The ADR-0024 fields of the wallet X-Ray: recent trades, 30-day PnL, funded-by, rug links, past calls, viewer, verdict.
// Every function returns null / undefined when the input is not enough: a number that cannot be computed honestly is never guessed.
import type { Level, TradeRow, XrayWalletResponse } from '@scry/shared';
import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { walletCalls } from '../db/schema.js';
import { iso } from './parse.js';
import { LEVEL_CAUTION_BELOW, LEVEL_DANGER_BELOW } from './rules.config.js';
import { QUOTE_MINTS, WALLET_HEADLINE as H, WSOL_MINT, WV } from './wallet.rules.config.js';
import type { Balance, SwapRow, TransferRow } from './wallet.parse.js';

type Verdict = NonNullable<XrayWalletResponse['verdict']>;

/** The token side of a swap: sold when the token was given for money, bought when money (or, in a token-token swap, the other token) was given for it. */
function leg(s: SwapRow): { side: 'buy' | 'sell'; mint: string; qty: number | null; sol: number | null; swap: boolean } | null {
  const { fromMint: f, toMint: t } = s;
  if (!f || !t || (QUOTE_MINTS.has(f) && QUOTE_MINTS.has(t))) return null;
  if (QUOTE_MINTS.has(t)) return { side: 'sell', mint: f, qty: s.fromAmount, sol: t === WSOL_MINT ? s.toAmount : null, swap: false };
  return { side: 'buy', mint: t, qty: s.toAmount, sol: f === WSOL_MINT ? s.fromAmount : null, swap: !QUOTE_MINTS.has(f) };
}

/** The newest trades of the wallet. The rows are the newest page, so the order is by time, newest first. */
export function recentTrades(swaps: SwapRow[], wallet: string, symbols: Map<string, string | null>): TradeRow[] {
  return swaps.flatMap((s) => {
    const l = leg(s);
    return l && s.hash && s.at !== null ? [{ at: s.at, row: { side: l.side, mint: l.mint, symbol: symbols.get(l.mint) ?? null, amountSol: l.sol, valueUsd: s.usd, trader: wallet, txHash: s.hash, at: iso(s.at) } }] : [];
  }).sort((a, b) => b.at - a.at).slice(0, WV.recentTrades).map((x) => x.row);
}

/**
 * Realized PnL of the last 30 days by average cost over the swaps of the window. Null when the window is cut (`complete` false),
 * when a swap lacks time, amount or USD value, when a token is swapped for another token, or when a sell exceeds what the window bought
 * (its cost basis is outside the window): a number would understate or guess.
 */
export function pnl30d(swaps: SwapRow[], complete: boolean, totalBought: Map<string, number | null>): XrayWalletResponse['pnl30d'] {
  if (!complete || swaps.some((s) => !s.fromMint || !s.toMint)) return null; // a swap with an unreadable mint may be a trade we cannot see
  const legs = swaps.map((s) => ({ s, l: leg(s) })).filter((x) => x.l);
  if (legs.some(({ s, l }) => l!.swap || s.at === null || s.usd === null || l!.qty === null || l!.qty <= 0)) return null;
  const held = new Map<string, { qty: number; cost: number }>();
  const bought = new Map<string, number>(); // what the whole window bought, per mint (a rebuy after a sell is still inside the window)
  for (const { l } of legs) if (l!.side === 'buy') bought.set(l!.mint, (bought.get(l!.mint) ?? 0) + l!.qty!);
  const closed: Array<[number, number]> = []; // [time, realized usd]
  for (const { s, l } of legs.sort((a, b) => a.s.at! - b.s.at!)) {
    const h = held.get(l!.mint) ?? { qty: 0, cost: 0 };
    if (l!.side === 'buy') { h.qty += l!.qty!; h.cost += s.usd!; held.set(l!.mint, h); continue; }
    if (l!.qty! > h.qty * (1 + WV.sellTolerance)) return null;
    // the PnL document's all-time bought amount must be what the window bought, else part of the holding (and its cost) lies before the window
    const all = totalBought.get(l!.mint);
    if (all === undefined || all === null || all > (bought.get(l!.mint) ?? 0) * (1 + WV.sellTolerance)) return null;
    const basis = h.qty > 0 ? h.cost * Math.min(1, l!.qty! / h.qty) : 0;
    h.qty = Math.max(0, h.qty - l!.qty!); h.cost -= basis; held.set(l!.mint, h);
    closed.push([s.at!, s.usd! - basis]);
  }
  let cum = 0;
  const all = closed.map(([at, pnl]): [number, number] => [at, Math.round((cum += pnl) * 100) / 100]);
  const n = WV.seriesMax;
  const series = all.length <= n ? all : Array.from({ length: n }, (_, i) => all[Math.round((i * (all.length - 1)) / (n - 1))]!);
  return { realizedUsd: Math.round(cum * 100) / 100, series, trades: legs.length, winRate: closed.length ? closed.filter(([, p]) => p > 0).length / closed.length : null };
}

/** The other side of a transfer of `wallet`. */
const other = (t: TransferRow, wallet: string) => (t.dir === 'in' ? t.from : t.dir === 'out' ? t.to : t.from === wallet ? t.to : t.from);

export const counterparties = (rows: TransferRow[], wallet: string): string[] => [...new Set(rows.flatMap((t) => { const o = other(t, wallet); return o && o !== wallet ? [o] : []; }))];

/** Transfers that are not the legs of a swap: the transfers API also lists the token and SOL legs of every swap (same `tx_hash`). */
export const withoutLegs = (rows: TransferRow[], swaps: SwapRow[]): TransferRow[] => {
  const legs = new Set(swaps.flatMap((s) => (s.hash ? [s.hash] : [])));
  return rows.filter((t) => !t.hash || !legs.has(t.hash));
};

/**
 * The transfer the visible activity starts with: the oldest non-swap transfer of the page (any direction, any token) is an incoming SOL transfer and no swap is older.
 * Needs both pages complete (the 30-day API window must not cut either); otherwise null. A dormant wallet topped up again looks the same.
 */
export function firstSolIn(all: TransferRow[], complete: boolean, swaps: SwapRow[] | null, swapsComplete: boolean): { from: string; at: number } | null {
  if (!complete || !swaps || !swapsComplete) return null;
  const rows = withoutLegs(all, swaps);
  if (rows.some((t) => t.at === null) || swaps.some((s) => s.at === null)) return null;
  const oldest = [...rows].sort((a, b) => a.at! - b.at!)[0];
  if (!oldest || oldest.dir !== 'in' || oldest.mint !== WSOL_MINT || !oldest.from || swaps.some((s) => s.at! < oldest.at!)) return null;
  return { from: oldest.from, at: oldest.at! };
}

/** Of `addrs`, those that created a token in `insider_sets`, and which of them created a token with an incident that reached the rug level. */
export async function creatorsAmong(db: PostgresJsDatabase, addrs: string[]): Promise<{ creators: Set<string>; rug: Set<string> }> {
  if (!addrs.length) return { creators: new Set(), rug: new Set() };
  const list = sql.join(addrs.map((a) => sql`${a}`), sql`, `);
  const rows = await db.execute<{ c: string; rug: boolean }>(sql`
    select s.meta ->> 'creator' as c, bool_or(i.id is not null) as rug
    from insider_sets s
    left join watches w on w.mint = s.mint
    left join incidents i on i.watch_id = w.id and i.level = ${WV.rugIncidentLevel}
    where s.meta ->> 'creator' in (${list}) group by 1`);
  return { creators: new Set(rows.map((r) => r.c)), rug: new Set(rows.filter((r) => r.rug).map((r) => r.c)) };
}

/** Remembers that someone asked the alignment of `wallet` for `mint`; the first-asked time stays, the post time follows the latest request. */
export async function recordCall(db: PostgresJsDatabase, wallet: string, mint: string, postMs: number): Promise<true> {
  await db.insert(walletCalls).values({ wallet, mint, postTs: new Date(postMs) })
    .onConflictDoUpdate({ target: [walletCalls.wallet, walletCalls.mint], set: { postTs: new Date(postMs) } });
  return true;
}
export async function calledMints(db: PostgresJsDatabase, wallet: string): Promise<string[]> {
  return (await db.execute<{ mint: string }>(sql`select mint from wallet_calls where wallet = ${wallet}`)).map((r) => r.mint);
}

const holds = (bs: Balance[]) => new Map(bs.filter((b) => b.amount !== null && b.amount > 0).map((b) => [b.mint, b]));
const isMoney = (b: Balance) => b.native || QUOTE_MINTS.has(b.mint);

/** `pastCalls` needs the wallet's balances for `stillHeld`; without them the schema has no half-filled form, so null. */
export const pastCalls = (mints: string[] | null, balances: Balance[] | null): XrayWalletResponse['pastCalls'] =>
  mints && balances ? { total: mints.length, stillHeld: mints.filter((m) => holds(balances).has(m)).length } : null;

/** "You": tokens both wallets hold now (money tokens left out), the biggest holdings of the examined wallet first. */
export function viewerBlock(wallet: Balance[], viewer: Balance[], mints: string[] | null): NonNullable<XrayWalletResponse['viewer']> {
  const mine = holds(viewer);
  const shared = [...holds(wallet).values()].filter((b) => mine.has(b.mint) && !isMoney(b)).sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  return {
    sharedTokens: shared.slice(0, WV.sharedMax).map((b) => ({ mint: b.mint, symbol: b.symbol })),
    heldCalls: mints && mints.length ? mints.filter((m) => mine.has(m)).length : null,
  };
}

const hl = (key: string, params: Record<string, number> = {}): Verdict['headline'] => ({ key, params });
/** What each penalty reads, and whether every one of those inputs arrived whole. A verdict without a penalty is sent only when all are true. */
export type Inputs = {
  swapsComplete: boolean; // swaps page read and not cut (kind, dumps, swap legs of the free-token and funder checks)
  transfersComplete: boolean; // transfers page read and not cut (rug links)
  creatorsRead: boolean; // creator lookup in the database succeeded
  callsRead: boolean; // recorded calls read (kind)
  alignmentBuilt: boolean; // true when no alignment was asked, or it was built
  freeChecked: boolean; // true when no token was asked, or its free-token check could be made
};
export const inputsComplete = (i: Inputs): boolean => Object.values(i).every(Boolean);

export type VerdictIn = {
  calls: number | null; trades30d: number | null; rugTransfers: number | null;
  alignment: XrayWalletResponse['alignment']; fundedByDeployer: boolean; freeReceived: boolean; complete: boolean;
};
/**
 * Score 100 minus the penalties that applied; the headline names the heaviest one. A CAUTION or DANGER found in partial data stands;
 * a CLEAN level is sent only when every input was complete (`complete`), otherwise the verdict is null: green never rests on missing data.
 */
export function walletVerdict(i: VerdictIn): Verdict | null {
  const a = i.alignment;
  const boughtBefore = !!a && a.firstBuyOffsetSec !== null && a.firstBuyOffsetSec < 0;
  const dumped = boughtBefore && (a!.sellsAfterPostPct >= WV.dumpSoldPct || a!.sellingNow);
  const hits: Array<{ pts: number; on: boolean; headline: Verdict['headline'] }> = [
    { pts: WV.rugPts, on: (i.rugTransfers ?? 0) >= 1, headline: hl(H.rugLinks, { n: i.rugTransfers ?? 0 }) },
    { pts: WV.dumpPts, on: dumped, headline: hl(H.shillerDumps, { pct: a?.sellsAfterPostPct ?? 0 }) },
    { pts: WV.deployerPts, on: i.fundedByDeployer, headline: hl(H.fundedByDeployer) },
    { pts: WV.freePts, on: i.freeReceived, headline: hl(H.freeTokens) },
  ].filter((h) => h.on);
  const kind = (i.calls ?? 0) >= 1 ? 'SHILLER' : (i.trades30d ?? 0) >= 1 ? 'TRADER' : 'UNKNOWN';
  const score = Math.max(0, WV.scoreStart - hits.reduce((s, h) => s + h.pts, 0));
  const level: Level = score < LEVEL_DANGER_BELOW ? 'DANGER' : score < LEVEL_CAUTION_BELOW ? 'CAUTION' : 'CLEAN';
  if (!i.complete && level === 'CLEAN') return null; // a light penalty leaves the level green, and the check that was not made could have changed it
  const clean = hl(kind === 'SHILLER' ? H.shillerClean : kind === 'TRADER' ? H.traderClean : H.unknown);
  return { level, score, headline: hits.length ? hits.reduce((a, b) => (b.pts > a.pts ? b : a)).headline : clean, computedBy: 'SCRY', kind };
}
