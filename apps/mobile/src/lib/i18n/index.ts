import type { I18n } from '@scry/shared';
import { en } from './en';
import { formatUsdShort } from '../usd';

/** The app ships English only. Device registration (POST /v1/devices) sends this locale to the server, and the native session (setSession) stores it. */
export const lang = 'en';

const dict: Record<string, string> = en;

/** ADR-0016: `ago` is whole seconds -> a short form from the `time.*` keys ("4m", "2h", "3d"); under 1 min it shows seconds. A string (transition period) is returned as is. No Intl.RelativeTimeFormat (Hermes). */
export function shortAgo(sec: number): string {
  const [unit, div] = sec < 60 ? ['s', 1] : sec < 3600 ? ['m', 60] : sec < 86400 ? ['h', 3600] : ['d', 86400];
  return t(`time.${unit}`, { n: Math.floor(Math.max(0, sec) / div) });
}

/** t({key, params}) or t(key, params): substitutes `{param}` (a numeric `usd` -> "$18K"); a key missing from the dictionary is returned as is (visible in the UI). */
export function t(key: string, params?: I18n['params']): string;
export function t(msg: { key: string; params?: I18n['params'] }): string;
export function t(a: string | { key: string; params?: I18n['params'] }, p?: I18n['params']): string {
  const { key, params = {} } = typeof a === 'string' ? { key: a, params: p } : a;
  return (dict[key] ?? key).replace(/\{(\w+)\}/g, (m, k: string) => {
    if (!(k in params)) return m;
    const v = params[k];
    if ((k === 'ago' || k === 'age') && typeof v === 'number') return shortAgo(v);
    return k === 'usd' && typeof v === 'number' ? formatUsdShort(v) : String(v);
  });
}
