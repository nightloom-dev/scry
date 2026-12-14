import type { I18n } from '@scry/shared';
import { en } from './en';
import { formatUsdShort } from '../usd';
import { ru } from './ru';

export type Lang = 'en' | 'ru';

/** ru, ru-RU, ru_RU → ru; всё остальное (и пустое) → en. */
export function pickLang(locale: string | undefined | null): Lang {
  return /^ru(?:[-_]|$)/i.test(locale ?? '') ? 'ru' : 'en';
}

// Локаль через Intl: expo-localization разрешён ADR-0003, но не установлен; Intl выбран, чтобы не пересобирать натив.
// ponytail: язык фиксируется на старте; смена языка системы подхватится после перезапуска приложения.
function deviceLocale(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return undefined;
  }
}

export const lang: Lang = pickLang(deviceLocale());

const dicts: Record<Lang, Record<string, string>> = { en, ru };

/** ADR-0016: `ago` — целые секунды → «4m»/«4 мин», «2h», «3d»; <1 мин — секунды. Строка (переходный период) — как есть. Без Intl.RelativeTimeFormat (Hermes). */
export function shortAgo(sec: number): string {
  const [unit, div] = sec < 60 ? ['s', 1] : sec < 3600 ? ['m', 60] : sec < 86400 ? ['h', 3600] : ['d', 86400];
  return t(`time.${unit}`, { n: Math.floor(Math.max(0, sec) / div) });
}

/** t({key, params}) или t(key, params): подставляет `{param}` (число `usd` -> «$18K»); нет ключа в ru → en; нет и там — ключ как есть (видно в UI). */
export function t(key: string, params?: I18n['params']): string;
export function t(msg: { key: string; params?: I18n['params'] }): string;
export function t(a: string | { key: string; params?: I18n['params'] }, p?: I18n['params']): string {
  const { key, params = {} } = typeof a === 'string' ? { key: a, params: p } : a;
  return (dicts[lang][key] ?? dicts.en[key] ?? key).replace(/\{(\w+)\}/g, (m, k: string) => {
    if (!(k in params)) return m;
    const v = params[k];
    if ((k === 'ago' || k === 'age') && typeof v === 'number') return shortAgo(v);
    return k === 'usd' && typeof v === 'number' ? formatUsdShort(v) : String(v);
  });
}
