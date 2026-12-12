// Позиции кошелька §4.5: разбор getTokenAccountsByOwner и разбиение на «оценённые» / «спам и неоценённые» (A-55).
import type { Verdict } from '@scry/shared';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
// ponytail: вердикты запрашиваем только у первых 20 минтов (по запросу X-Ray на минт); остальные — «неоценённые». Батч — когда появится серверный эндпоинт позиций.
export const MAX_VERDICTS = 20;

export type Position = { mint: string; amount: number };

type ParsedAccount = { account?: { data?: { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmountString?: string } } } } } };

/** Ответы kit-RPC (`{value}`, по одному на программу) → позиции с amount > 0, минт на нескольких аккаунтах суммируется, порядок — по убыванию количества. Нет `value` — ошибка. */
export function parseTokenAccounts(responses: unknown[]): Position[] {
  const byMint = new Map<string, Position>();
  for (const r of responses) {
    const value = (r as { value?: ParsedAccount[] } | null)?.value;
    if (!Array.isArray(value)) throw new Error('bad getTokenAccountsByOwner response');
    for (const a of value) {
      const info = a.account?.data?.parsed?.info;
      const amount = Number(info?.tokenAmount?.uiAmountString ?? 0);
      if (!info?.mint || !(amount > 0)) continue;
      byMint.set(info.mint, { mint: info.mint, amount: (byMint.get(info.mint)?.amount ?? 0) + amount });
    }
  }
  return [...byMint.values()].sort((x, y) => y.amount - x.amount);
}

export type Rated<P> = P & { verdict: Verdict };

/** Оценённые — есть вердикт и он не UNKNOWN; остальное (ошибка/нет данных/UNKNOWN/вне лимита) — спам/неоценённые. */
export function splitPositions<P extends { mint: string }>(positions: P[], verdicts: Record<string, Verdict | undefined>) {
  const rated: Rated<P>[] = [];
  const spam: P[] = [];
  for (const p of positions) {
    const verdict = verdicts[p.mint];
    if (verdict && verdict.status !== 'UNKNOWN') rated.push({ ...p, verdict });
    else spam.push(p);
  }
  return { rated, spam };
}
