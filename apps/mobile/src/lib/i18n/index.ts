import type { I18n } from '@scry/shared';
import { en } from './en';

const dict: Record<string, string> = en;

/** t({key, params}) или t(key, params): подставляет `{param}`; неизвестный ключ возвращается как есть (видно в UI). */
export function t(key: string, params?: I18n['params']): string;
export function t(msg: { key: string; params?: I18n['params'] }): string;
export function t(a: string | { key: string; params?: I18n['params'] }, p?: I18n['params']): string {
  const { key, params = {} } = typeof a === 'string' ? { key: a, params: p } : a;
  return (dict[key] ?? key).replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}
