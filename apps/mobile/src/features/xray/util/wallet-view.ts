// Блоки X-Ray кошелька по ADR-0024 (SheetWallet, SheetShiller, XRayWallet): нет поля в ответе — нет блока.
import type { I18n, Level, XrayWalletResponse } from '@scry/shared';

import { ellipsify } from '../../../lib/format';

type W = Pick<XrayWalletResponse, 'verdict' | 'pnl30d' | 'fundedBy' | 'rugDeployerTransfers' | 'pastCalls' | 'viewer'>;
export type Line = { key: string; label: string; value: I18n | string; tone: 'ink' | 'caution' | 'danger' };

export type WalletView = {
  /** Тип кошелька для шапки; UNKNOWN и отсутствие вердикта — без подписи. */
  kind: 'TRADER' | 'SHILLER' | null;
  verdict: { level: Level; score: number; headline: I18n } | null;
  /** График и итог PnL за 30 дней (USD). */
  pnl: { usd: number; series: [number, number][] } | null;
  /** Строки под графиком: Win rate, Funded by, Rug deployers, Past calls, You. */
  lines: Line[];
};

const v = (key: string, params: I18n['params'] = {}): I18n => ({ key, params });

/** Строки только из присутствующих полей; `label` — ключ i18n подписи, `value` — I18n значения. */
export function walletView(w: W): WalletView {
  const lines: Line[] = [];
  const p = w.pnl30d;
  if (p?.winRate != null) lines.push({ key: 'win', label: 'wallet_xray.extra.win', value: v('wallet_xray.extra.win_value', { pct: Math.round(p.winRate * 100), trades: p.trades }), tone: 'ink' });
  const f = w.fundedBy;
  if (f) lines.push({ key: 'funded', label: 'wallet_xray.extra.funded', value: f.label ?? v(`wallet_xray.extra.funded.${f.kind}`), tone: f.kind === 'deployer' ? 'danger' : 'ink' });
  const rug = w.rugDeployerTransfers;
  if (rug != null) lines.push({ key: 'rug', label: 'wallet_xray.extra.rug', value: rug === 0 ? v('wallet_xray.extra.rug_none') : v('wallet_xray.extra.rug_n', { n: rug }), tone: rug === 0 ? 'ink' : 'danger' });
  const pc = w.pastCalls;
  if (pc) lines.push({ key: 'past', label: 'wallet_xray.extra.past', value: v('wallet_xray.extra.past_value', { held: pc.stillHeld, total: pc.total }), tone: 'ink' });
  const y = w.viewer;
  if (y) {
    const [a, b] = y.sharedTokens.map((s) => (s.symbol ? `$${s.symbol}` : ellipsify(s.mint, 4)));
    const n = y.sharedTokens.length;
    if (a) lines.push({ key: 'you', label: 'wallet_xray.extra.you_share', value: v(`wallet_xray.extra.you_shared.${n > 2 ? 'many' : n > 1 ? 'two' : 'one'}`, { a, b: b ?? '', n: n - 2 }), tone: 'ink' });
    else if (y.heldCalls != null) lines.push({ key: 'you', label: 'wallet_xray.extra.you_hold', value: y.heldCalls > 0 ? v('wallet_xray.extra.you_held', { n: y.heldCalls }) : v('wallet_xray.extra.you_none'), tone: 'ink' });
  }
  const verdict = w.verdict ?? null;
  return {
    kind: verdict && verdict.kind !== 'UNKNOWN' ? verdict.kind : null,
    verdict: verdict && { level: verdict.level, score: verdict.score, headline: verdict.headline },
    pnl: p ? { usd: p.realizedUsd, series: p.series } : null,
    lines,
  };
}
