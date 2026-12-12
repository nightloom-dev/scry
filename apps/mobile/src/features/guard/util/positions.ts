// Позиции кошелька §4.5: разбор getTokenAccountsByOwner и разбиение на «оценённые» / «спам и неоценённые» (A-55).
import type { Verdict } from '@scry/shared';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
// ponytail: потолок 20 минтов на вердикты (по одному запросу X-Ray на минт); пагинация/батч — когда появится серверный эндпоинт позиций.
export const MAX_POSITIONS = 20;

export type Position = { mint: string; amount: number; decimals: number };

type ParsedAccount = { account?: { data?: { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmount?: number | null; uiAmountString?: string; decimals?: number } } } } } };

/** Ответы RPC (по одному на программу) → позиции с amount > 0; один минт на нескольких аккаунтах суммируется, порядок — по убыванию количества, не больше MAX_POSITIONS. */
export function parseTokenAccounts(responses: unknown[]): Position[] {
  const byMint = new Map<string, Position>();
  for (const r of responses) {
    for (const a of (r as { result?: { value?: ParsedAccount[] } } | null)?.result?.value ?? []) {
      const info = a.account?.data?.parsed?.info;
      const amount = Number(info?.tokenAmount?.uiAmountString ?? info?.tokenAmount?.uiAmount ?? 0);
      if (!info?.mint || !(amount > 0)) continue;
      const prev = byMint.get(info.mint);
      byMint.set(info.mint, { mint: info.mint, amount: (prev?.amount ?? 0) + amount, decimals: info.tokenAmount?.decimals ?? 0 });
    }
  }
  return [...byMint.values()].sort((x, y) => y.amount - x.amount).slice(0, MAX_POSITIONS);
}

export type Rated<P> = P & { verdict: Verdict };

/** Оценённые — есть вердикт и он не UNKNOWN; остальное (ошибка/нет данных/UNKNOWN) — спам/неоценённые. */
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
