// Alarm texts. Headline and event keys exist in the mobile dictionaries (headline.lp_removed, headline.insiders_exiting, event.signal.S1-S8).
// `reason`, `statusText` and `tts` of AlarmPush are plain strings (already rendered); English until the device locale is wired.
import type { I18n } from '@scry/shared';
import { SKR_MINT } from '@scry/shared';
import { SKR_UNLOCK_HOURS } from './detector.config.js';
import type { Signal } from './engine.js';

export type AlarmTexts = { headline: I18n; reason: string; tts: string };

export function textsFor(s: Signal, mint: string): AlarmTexts {
  const p = s.params;
  const skr = mint === SKR_MINT && s.id === 'S8' ? ` Staked SKR unlocks only after ${SKR_UNLOCK_HOURS} hours.` : '';
  switch (s.id) {
    case 'S1': return { headline: { key: 'headline.lp_removed', params: { pct: p.pct! } }, reason: `LP -${p.pct}% in ${p.sec} s`, tts: `liquidity minus ${p.pct} percent` };
    case 'S2': return { headline: { key: 'event.signal.S2', params: {} }, reason: `Reserve fell ${p.pp} pp more than the price explains`, tts: 'the pool reserve is draining faster than the price explains' };
    case 'S3': return { headline: { key: 'headline.insiders_exiting', params: { k: p.k!, n: p.n!, usd: p.usd!, ago: p.ago! } }, reason: `${p.k} of ${p.n} insiders sold $${p.usd}`, tts: `${p.k} of ${p.n} insiders are selling` };
    case 'S4': return { headline: { key: 'event.signal.S4', params: {} }, reason: `${p.sellers} sellers vs ${p.buyers} buyers`, tts: 'sellers outweigh buyers' };
    case 'S5': return { headline: { key: 'event.signal.S5', params: {} }, reason: `Price -${p.pct}% in ${p.sec} s`, tts: `price crashed ${p.pct} percent` };
    case 'S6': return { headline: { key: 'event.signal.S6', params: {} }, reason: `Top holder ${p.wallet} sold ${p.pct}%`, tts: 'a top holder is selling' };
    case 'S7': return { headline: { key: 'event.signal.S7', params: {} }, reason: `Depeg: ${p.dev}% off $1`, tts: `stablecoin depeg, ${p.dev} percent off one dollar` };
    case 'S8': return { headline: { key: 'event.signal.S8', params: {} }, reason: (s.detail.insight !== undefined && !p.pct ? 'New CoinGecko insight' : `Price -${p.pct}% in 1 h`) + skr, tts: `sharp move of the asset.${skr}` };
  }
}

const GUARD: Record<'auto' | 'call_only' | 'pin', string> = { auto: 'Guard is armed.', call_only: 'Guard is call-only.', pin: 'Pinned, no guard.' };
/** Second line of a notice: the signal's own numbers plus the guard mode; undefined when the signal carries no numbers. */
export function noticeDetail(s: Signal, mode: 'auto' | 'call_only' | 'pin'): string | undefined {
  const p = s.params;
  const line = (() => {
    switch (s.id) {
      case 'S1': return p.pct !== undefined && p.sec !== undefined ? `Pool liquidity fell ${p.pct}% in ${p.sec} s.` : undefined;
      case 'S2': return p.pp !== undefined ? `The reserve fell ${p.pp} pp beyond the price move.` : undefined;
      case 'S3': return p.k !== undefined && p.n !== undefined && p.usd !== undefined ? `Early buyers sold $${p.usd} (${p.k} of ${p.n}).` : undefined;
      case 'S4': return p.sellers !== undefined && p.buyers !== undefined ? `${p.sellers} sellers vs ${p.buyers} buyers in 5 min.` : undefined;
      case 'S5': return p.pct !== undefined && p.sec !== undefined ? `Price fell ${p.pct}% in ${p.sec} s.` : undefined;
      case 'S6': return p.pct !== undefined ? `A top holder sold ${p.pct}%.` : undefined;
      case 'S7': return p.dev !== undefined ? `Price is ${p.dev}% off $1.` : undefined;
      case 'S8': return p.pct ? `Price fell ${p.pct}% in 1 h.` : undefined;
    }
  })();
  return line && `${line} ${GUARD[mode]}`;
}
