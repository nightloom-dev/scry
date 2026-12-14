// Чистая логика компактных карточек шторки (макеты SheetClean/Caution/Wallet): какие факты и строки показать.
import type { Fact, Verdict, XrayTokenResponse, XrayWalletResponse } from '@scry/shared';
import { groupFacts } from './xray-card';

/** Группа фактов → строка шторки «Ликвидность» / «Инсайдеры». */
export const SHEET_GROUPS = ['liquidity', 'smart_money'] as const satisfies Fact['group'][];

/** Факты, из которых сервер собирает фразу «Insiders exiting» (token.ts headlineOf): отдельной строкой они дублировали бы заголовок. */
const INSIDERS_FACTS = ['fact.lp_removed', 'fact.top_traders_exited'];

/** Факт уже сказан заголовком: тот же суффикс (`headline.low_liquidity` ↔ `fact.low_liquidity`) или составная фраза инсайдеров. */
const saidByHeadline = (f: Fact, headlineKey: string) => f.title.key.replace(/^fact\./, 'headline.') === headlineKey || (headlineKey === 'headline.insiders_exiting' && INSIDERS_FACTS.includes(f.title.key));

/**
 * Факты шторки под заголовком вердикта: у клона первым — объяснение клона; затем главный (худший по серьёзности) факт
 * каждой из SHEET_GROUPS, в этом порядке. Факт, который уже сказал заголовок, пропускается (берётся следующий в группе); пустые группы тоже.
 */
export function sheetFacts(facts: Fact[], verdict: Pick<Verdict, 'headline' | 'status'>): Fact[] {
  const fresh = facts.filter((f) => !saidByHeadline(f, verdict.headline.key));
  const clone = verdict.status === 'CLONE' ? fresh.find((f) => f.title.key.startsWith('fact.clone')) : undefined;
  const groups = groupFacts(fresh.filter((f) => f !== clone));
  return [...(clone ? [clone] : []), ...SHEET_GROUPS.flatMap((g) => groups.find((x) => x.group === g)?.facts.slice(0, 1) ?? [])];
}

/** «У тебя»: сумма позиции в токене и её цена в USD (null — цены нет); null — позиции нет. */
export function holdView(personal: XrayTokenResponse['personal'], priceUsd: number | null): { amount: number; usd: number | null } | null {
  if (!personal || personal.holdingAmount <= 0) return null;
  return { amount: personal.holdingAmount, usd: priceUsd === null ? null : personal.holdingAmount * priceUsd };
}

export type WalletRow = { key: 'win' | 'free'; tone: 'ink' | 'caution'; pct?: number };

/** Строки компактной карточки кошелька только из полей контракта: доля прибыльных и «получил бесплатно». */
export function walletRows(w: Pick<XrayWalletResponse, 'profitableShare' | 'token'>): WalletRow[] {
  const rows: WalletRow[] = [];
  if (w.profitableShare !== null) rows.push({ key: 'win', tone: 'ink', pct: Math.round(w.profitableShare * 100) });
  if (w.token) rows.push({ key: 'free', tone: w.token.freeReceived ? 'caution' : 'ink' });
  return rows;
}
