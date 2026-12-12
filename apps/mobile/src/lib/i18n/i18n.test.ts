import { describe, expect, it, vi } from 'vitest';
import { en } from './en';
import { pickLang } from './index';
import { ru } from './ru';

const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('i18n', () => {
  it('множества ключей ru и en совпадают', () => {
    expect(Object.keys(ru).sort()).toEqual(Object.keys(en).sort());
  });
  it('плейсхолдеры {x} совпадают по каждому ключу', () => {
    for (const k of Object.keys(en) as (keyof typeof en)[]) expect([k, ph(ru[k])]).toEqual([k, ph(en[k])]);
  });
  it('выбор локали', () => {
    expect(pickLang('ru-RU')).toBe('ru');
    expect(pickLang('ru')).toBe('ru');
    expect(pickLang('ru_RU')).toBe('ru');
    expect(pickLang('de-DE')).toBe('en');
    expect(pickLang('en-US')).toBe('en');
    expect(pickLang(undefined)).toBe('en');
  });
  it('t() берёт язык из локали устройства', async () => {
    const orig = Intl.DateTimeFormat.prototype.resolvedOptions;
    const load = async (locale: string) => {
      Intl.DateTimeFormat.prototype.resolvedOptions = function (this: Intl.DateTimeFormat) {
        return { ...orig.call(this), locale };
      };
      vi.resetModules();
      return (await import('./index')).t;
    };
    try {
      expect((await load('ru-RU'))('trade.buy')).toBe('Купить');
      expect((await load('de-DE'))('trade.buy')).toBe('Buy');
    } finally {
      Intl.DateTimeFormat.prototype.resolvedOptions = orig;
    }
  });
});
