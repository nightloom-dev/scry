import { describe, expect, it, vi } from 'vitest';
import { IncidentAckRequest } from '@scry/shared';
import incident from '@scry/shared/fixtures/incident.json';
import incidentCalls from '@scry/shared/fixtures/incident.calls.json';
import quick from '@scry/shared/fixtures/xrayToken.quick.json';
import quoteBlock from '@scry/shared/fixtures/tradeQuote.block.json';
import quoteReasons from '@scry/shared/fixtures/tradeQuote.reasons.json';
import resolveHints from '@scry/shared/fixtures/resolve.hints.json';
import { en } from './en';
import { pickLang, shortAgo, t } from './index';
import { ru } from './ru';

const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
/** Ключ с сервера есть в en, а его плейсхолдеры = params. */
const expectText = (k: string, params: object = {}) =>
  expect([k, k in en, ph((en as Record<string, string>)[k] ?? '')]).toEqual([k, true, Object.keys(params).sort()]);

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
      expectText(e.text.key, e.text.params);
    }
  });
  it('проверка цены: ключи checkReasons из фикстур квоты есть в en', () => {
    for (const r of [...quoteBlock.checkReasons, ...quoteReasons.checkReasons]) expectText(r.key, r.params);
  });
  it('проверка цены: причина check.no_verdict (сервер ставит её котировке без вердикта) есть в en и ru', () => {
    expectText('check.no_verdict', {});
    expect((ru as Record<string, string>)['check.no_verdict']).toBe('Вердикт токена сейчас недоступен');
  });
  it('подсказки resolve: ключи hint из фикстуры (собрана кодом сервера) есть в en', () => {
    for (const { hint } of resolveHints.results) expectText(hint.key, hint.params);
  });
  it('ack-действия контракта и сигналы S2…S8: ключи в en', () => {
    for (const k of [...IncidentAckRequest.shape.action.options.map((a) => `event.ack.${a}`), ...[2, 3, 4, 5, 6, 7, 8].map((n) => `event.signal.S${n}`)])
      expect([k, k in en]).toEqual([k, true]);
  });
  it('серверные факты X-Ray и событие ручного выхода: ключи в en, плейсхолдеры = params сервера', () => {
    const p = (...k: string[]) => Object.fromEntries(k.map((x) => [x, 1]));
    const spec: Record<string, string[]> = {
      'event.tx.exit_manual': [], 'fact.top10_concentrated': ['pct'], 'fact.creator_holds': ['pct'], 'fact.creator_sold': ['pct', 'usd', 'ago'],
      'fact.liquidity_unlocked': ['pct'], 'fact.low_liquidity': ['usd'], 'fact.clone_ambiguous': ['symbol', 'count'], 'fact.pump_holders_falling': ['pct', 'from', 'to'],
      'fact.sell_pressure': ['sellers', 'buyers'], 'fact.gt_score_low': ['score'], 'fact.serial_launcher': ['count'], 'fact.token_extension_risk': ['list'],
      'fact.bundled_launch': ['pct', 'wallets'], 'fact.rwa_issuer_rights': [], 'fact.data_incomplete': ['section'], 'fact.unpriced_assets': ['count'],
      'fact.sold_more_than_bought': [], 'fact.free_transfers': ['count', 'days'], 'fact.selling_now': [],
      'headline.rwa_premium': ['pct'], 'headline.rwa_thin_liquidity': ['usd'], 'headline.rwa_no_pool': [], 'headline.rwa_clean': [],
      'note.ticker_clone_new': ['hours'], 'note.ticker_listed': [], 'note.ticker_original': [], 'note.ticker_clone': [],
    };
    for (const [k, v] of Object.entries(spec)) expectText(k, p(...v));
  });
  it('headline главного факта: для каждого critical/warn факта сервера есть headline.<суффикс>, плейсхолдеры headline входят в params факта', () => {
    // Суффиксы critical/warn из apps/server/src/xray: rules.core.ts, rules.pool.ts, rules.smart.ts, clones.ts (R12 + создатель = headline.insiders_exiting).
    const suffixes = [
      'mint_authority_active', 'freeze_authority_active', 'honeypot', 'creator_holds', 'gt_score_low', 'token_extension_risk',
      'liquidity_unlocked', 'pool_young', 'low_liquidity', 'sell_pressure', 'lp_removed', 'creator_sold',
      'top10_concentrated', 'top_traders_exited', 'pump_holders_falling', 'serial_launcher', 'bundled_launch', 'clone', 'insiders_exiting',
    ];
    const d = en as Record<string, string>;
    for (const s of suffixes) {
      const f = `fact.${s}`, h = `headline.${s}`;
      expect([h, h in en, h in ru]).toEqual([h, true, true]);
      if (f in d) expect([h, ph(d[h]!).filter((x) => !ph(d[f]!).includes(x))]).toEqual([h, []]);
    }
    expectText('alignment.bought_after_post', { pct: 1, min: 1 });
    expectText('alignment.bought_before_post', { pct: 1, min: 1 });
    expectText('alignment.no_buy');
  });
  it('ago: секунды → короткий формат; строка как есть', () => {
    expect([shortAgo(30), shortAgo(240), shortAgo(7200), shortAgo(3 * 86400)]).toEqual(['30s', '4m', '2h', '3d']);
    expect(t('fact.lp_removed', { usd: 1, pct: 2, ago: 240 })).toBe('$1 liquidity (2%) removed 4m ago');
    expect(t('fact.lp_removed', { usd: 1, pct: 2, ago: '4m' })).toBe('$1 liquidity (2%) removed 4m ago');
    expect(t('fact.pool_young', { age: 1800 })).toBe('Pool is only 30m old');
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
