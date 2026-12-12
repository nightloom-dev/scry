// Экран «Щиты» (макет Shields): позиции + Guard в строки, итоги «Saved» / «Protected now», признак «Monitoring on».
import type { Guard, Level, Verdict } from '@scry/shared';

import { canCancel } from './guard';
import type { Position } from './positions';

export type TokenInfo = { symbol: string; priceUsd: number | null };

export type ShieldRow = {
  mint: string;
  amount: number | null;
  /** amount × цена; null — цены нет или позиции нет. */
  value: number | null;
  level: Level | null;
  score: number | null;
  guard: Guard | null;
  /** Вердикт ещё грузится. */
  pending: boolean;
};

/** SPEC §11 (пункт про heartbeat): без heartbeat дольше 60 с мониторинг считается неработающим. */
export const HEARTBEAT_MAX_AGE_MS = 60_000;

/** «Monitoring on» — только если сервер прислал свежий heartbeat (null — не утверждаем). */
export const monitoringOn = (heartbeatAt: string | null | undefined, now: number) => {
  const at = heartbeatAt ? Date.parse(heartbeatAt) : NaN;
  return Number.isFinite(at) && now - at <= HEARTBEAT_MAX_AGE_MS;
};

const valueOf = (amount: number, token?: TokenInfo) => (token?.priceUsd != null ? amount * token.priceUsd : null);

/** Живой Guard важнее, дальше — свежее по armedAt. ponytail: один Guard на минт в строке; несколько — показываем главный. */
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
  /** Позиции загружены: Guard без позиции тогда держит 0, иначе значение неизвестно. */
  loaded?: boolean;
};

/**
 * rows — позиции с вердиктом или Guard (и Guard без позиции: Executed/Cancelled);
 * notRated — есть цена, но нет вердикта (кнопка Scan); hidden — остальное (спам, без данных).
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
  return { rows, notRated, hidden };
}

/** «Saved» — сумма известных savedUsd. */
export const savedTotal = (guards: Pick<Guard, 'savedUsd'>[]) => guards.reduce((s, g) => s + (g.savedUsd ?? 0), 0);

/** «Protected now» — стоимость позиций под живым Guard (без цены — 0). */
export const protectedTotal = (rows: Pick<ShieldRow, 'value' | 'guard'>[]) => rows.reduce((s, r) => (r.guard && canCancel(r.guard) ? s + (r.value ?? 0) : s), 0);
