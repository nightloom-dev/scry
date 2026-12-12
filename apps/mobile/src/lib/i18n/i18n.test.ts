import { describe, expect, it, vi } from 'vitest';
import { IncidentAckRequest } from '@scry/shared';
import incident from '@scry/shared/fixtures/incident.json';
import incidentCalls from '@scry/shared/fixtures/incident.calls.json';
import quick from '@scry/shared/fixtures/xrayToken.quick.json';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { routes } from '@scry/shared';
import { en } from './en';
import { pickLang, shortAgo, t } from './index';
import { ru } from './ru';

const fixtures = join(import.meta.dirname, '../../../../../packages/shared/fixtures');
const fixture = (name: string) => JSON.parse(readFileSync(join(fixtures, name), 'utf8')) as unknown;
const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('i18n', () => {
  it('множества ключей ru и en совпадают', () => {
    expect(Object.keys(ru).sort()).toEqual(Object.keys(en).sort());
  });
  it('плейсхолдеры {x} совпадают по каждому ключу', () => {
    for (const k of Object.keys(en) as (keyof typeof en)[]) expect([k, ph(ru[k])]).toEqual([k, ph(en[k])]);
  });
  it('быстрый X-Ray: факты и headline сервера (headline.<суффикс главного факта>) есть в словаре', () => {
    const keys = quick.verdict.facts.flatMap((f) => (f.severity === 'critical' || f.severity === 'warn' ? [f.title.key, f.title.key.replace(/^fact\./, 'headline.')] : [f.title.key]));
    expect(keys).toContain(quick.verdict.headline.key);
    for (const k of keys) expect([k, (en as Record<string, string>)[k]]).toEqual([k, expect.any(String)]);
  });
  it('лента инцидента: ключи событий есть в en, плейсхолдеры = params', () => {
    for (const e of [...incident.events, ...incidentCalls.events]) {
      const k = e.text.key as keyof typeof en;
      expect([k, k in en, ph(en[k] ?? '')]).toEqual([k, true, Object.keys(e.text.params).sort()]);
    }
  });
  it('проверка цены: ключи checkReasons из фикстур квоты есть в en, плейсхолдеры = params', () => {
    const reasons = readdirSync(fixtures)
      .filter((f) => f.startsWith('tradeQuote'))
      .flatMap((f) => routes.tradeQuote.response.parse(fixture(f)).checkReasons);
    expect(reasons.length).toBeGreaterThan(1);
    for (const r of reasons) expect([r.key, r.key in en, ph((en as Record<string, string>)[r.key] ?? '')]).toEqual([r.key, true, Object.keys(r.params).sort()]);
  });
  it('подсказки resolve: ключи hint из фикстуры есть в en, плейсхолдеры = params', () => {
    const { results } = routes.resolve.response.parse(fixture('resolve.hints.json'));
    expect(results.length).toBeGreaterThan(1);
    for (const { hint } of results) {
      const k = hint?.key ?? '';
      expect([k, k in en, ph((en as Record<string, string>)[k] ?? '')]).toEqual([k, true, Object.keys(hint?.params ?? {}).sort()]);
    }
  });
  it('ack-действия контракта и сигналы S2…S8: ключи в en', () => {
    for (const k of [...IncidentAckRequest.shape.action.options.map((a) => `event.ack.${a}`), ...[2, 3, 4, 5, 6, 7, 8].map((n) => `event.signal.S${n}`)])
      expect([k, k in en]).toEqual([k, true]);
  });
  it('ago: секунды → короткий формат; строка как есть', () => {
    expect([shortAgo(30), shortAgo(240), shortAgo(7200), shortAgo(3 * 86400)]).toEqual(['30s', '4m', '2h', '3d']);
    expect(t('fact.lp_removed', { usd: 1, pct: 2, ago: 240 })).toBe('$1 liquidity (2%) removed 4m ago');
    expect(t('fact.lp_removed', { usd: 1, pct: 2, ago: '4m' })).toBe('$1 liquidity (2%) removed 4m ago');
  });
  it('ago по-русски', async () => {
    const orig = Intl.DateTimeFormat.prototype.resolvedOptions;
    Intl.DateTimeFormat.prototype.resolvedOptions = function (this: Intl.DateTimeFormat) {
      return { ...orig.call(this), locale: 'ru-RU' };
    };
    try {
      vi.resetModules();
      const m = await import('./index');
      expect([30, 240, 7200, 3 * 86400].map(m.shortAgo)).toEqual(['30 с', '4 мин', '2 ч', '3 д']);
    } finally {
      Intl.DateTimeFormat.prototype.resolvedOptions = orig;
    }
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
