import type { I18n } from '@scry/shared';
import { en } from './en';
import { formatUsdShort } from '../usd';
import { ru } from './ru';

export type Lang = 'en' | 'ru';

/** ru, ru-RU, ru_RU -> ru; everything else (and empty) -> en. */
export function pickLang(locale: string | undefined | null): Lang {
  return /^ru(?:[-_]|$)/i.test(locale ?? '') ? 'ru' : 'en';
}

// Locale via Intl: expo-localization is allowed by ADR-0003 but not installed; Intl avoids a native rebuild.
// Limitation: the language is fixed at start; a system language change is picked up after an app restart.
function deviceLocale(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return undefined;
  }
}

export const lang: Lang = pickLang(deviceLocale());

const dicts: Record<Lang, Record<string, string>> = { en, ru };

/** ADR-0016: `ago` is whole seconds -> a short form from the `time.*` keys of the current language (en "4m", "2h", "3d"); under 1 min it shows seconds. A string (transition period) is returned as is. No Intl.RelativeTimeFormat (Hermes). */
export function shortAgo(sec: number): string {
  const [unit, div] = sec < 60 ? ['s', 1] : sec < 3600 ? ['m', 60] : sec < 86400 ? ['h', 3600] : ['d', 86400];
  return t(`time.${unit}`, { n: Math.floor(Math.max(0, sec) / div) });
}

/** t({key, params}) or t(key, params): substitutes `{param}` (a numeric `usd` -> "$18K"); a key missing in ru falls back to en; missing there too, the key is returned as is (visible in the UI). */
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
