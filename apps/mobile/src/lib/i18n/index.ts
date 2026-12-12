import type { I18n } from '@scry/shared';
import { en } from './en';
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

/** t({key, params}) или t(key, params): подставляет `{param}`; нет ключа в ru → en; нет и там — ключ как есть (видно в UI). */
export function t(key: string, params?: I18n['params']): string;
export function t(msg: { key: string; params?: I18n['params'] }): string;
export function t(a: string | { key: string; params?: I18n['params'] }, p?: I18n['params']): string {
  const { key, params = {} } = typeof a === 'string' ? { key: a, params: p } : a;
  return (dicts[lang][key] ?? dicts.en[key] ?? key).replace(/\{(\w+)\}/g, (m, k: string) =>
    k in params ? String(params[k]) : m,
  );
}
