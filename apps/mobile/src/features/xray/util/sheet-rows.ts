// Чистая логика компактных карточек шторки (макеты SheetClean/Caution/Wallet): какие факты и строки показать.
import type { Fact, XrayTokenResponse, XrayWalletResponse } from '@scry/shared';
import { groupFacts } from './xray-card';

/** Группа фактов → строка шторки «Ликвидность» / «Инсайдеры». */
export const SHEET_GROUPS = ['liquidity', 'smart_money'] as const satisfies Fact['group'][];

/** Главный (худший по серьёзности) факт каждой из SHEET_GROUPS, в этом порядке; пустые группы пропускаются. */
export function sheetFacts(facts: Fact[]): Fact[] {
  const groups = groupFacts(facts);
  return SHEET_GROUPS.flatMap((g) => groups.find((x) => x.group === g)?.facts.slice(0, 1) ?? []);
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
