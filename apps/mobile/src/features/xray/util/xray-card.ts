// Чистая логика карточки X-Ray (§4.6, §11.5): группировка фактов, выбор вердикта quick/deep, Level -> цвет/иконка/текст.
import type { Fact, Level, Verdict } from '@scry/shared';

/** Порядок групп — «Кто на другой стороне», §4.6 п.2. */
export const GROUP_ORDER: Fact['group'][] = ['creator', 'liquidity', 'smart_money', 'crowd', 'flow', 'context', 'community'];
const SEVERITY_RANK: Record<Fact['severity'], number> = { critical: 0, warn: 1, info: 2, positive: 3 };

export type FactGroupView = { group: Fact['group']; titleKey: string; facts: Fact[] };

/** Непустые группы в порядке GROUP_ORDER; внутри — от худшей серьёзности к лучшей (стабильно). */
export function groupFacts(facts: Fact[]): FactGroupView[] {
  return GROUP_ORDER.flatMap((group) => {
    const own = facts.filter((f) => f.group === group).sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
    return own.length ? [{ group, titleKey: `xray.group.${group}`, facts: own }] : [];
  });
}

/** Глубокий вердикт заменяет быстрый целиком и помечается «уточнено»; пока его нет — быстрый. */
export function pickVerdict(quick?: Verdict, deep?: Verdict): { verdict: Verdict | undefined; refined: boolean } {
  return deep ? { verdict: deep, refined: true } : { verdict: quick, refined: false };
}

/** §11.5: уровень = цвет + текст + иконка (Ionicons). */
export const LEVEL_VIEW: Record<Level, { labelKey: string; icon: 'checkmark-circle' | 'alert-circle' | 'close-circle'; textClass: string; color: string; bgClass: string }> = {
  CLEAN: { labelKey: 'xray.level.CLEAN', icon: 'checkmark-circle', textClass: 'text-green-700 dark:text-green-400', color: '#15803d', bgClass: 'bg-green-100 dark:bg-green-950' },
  CAUTION: { labelKey: 'xray.level.CAUTION', icon: 'alert-circle', textClass: 'text-amber-700 dark:text-amber-400', color: '#b45309', bgClass: 'bg-amber-100 dark:bg-amber-950' },
  DANGER: { labelKey: 'xray.level.DANGER', icon: 'close-circle', textClass: 'text-red-700 dark:text-red-400', color: '#b91c1c', bgClass: 'bg-red-100 dark:bg-red-950' },
};

const fmt = (n: number, o: Intl.NumberFormatOptions) => n.toLocaleString('en-US', o);
/** Цена токена: < 1 — 4 значащие цифры (0.00042 -> $0.00042), >= 1 — 2 знака после запятой. */
export const formatPrice = (n: number | null) =>
  n === null ? '-' : `$${fmt(n, n < 1 ? { maximumSignificantDigits: 4 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Суммы: 2 знака, минус перед `$`. */
export const formatUsd = (n: number | null) =>
  n === null ? '-' : `${n < 0 ? '\u2212' : ''}$${fmt(Math.abs(n), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
