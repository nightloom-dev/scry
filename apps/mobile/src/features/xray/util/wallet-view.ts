// Wallet X-Ray blocks (ADR-0024): a field missing from the response means no block.
import type { I18n, Level, XrayWalletResponse } from '@scry/shared';

import { ellipsify } from '../../../lib/format';

type W = Pick<XrayWalletResponse, 'verdict' | 'pnl30d' | 'fundedBy' | 'rugDeployerTransfers' | 'pastCalls' | 'viewer'>;
export type Line = { key: string; label: string; value: I18n | string; tone: 'ink' | 'caution' | 'danger' };

export type WalletView = {
  /** Wallet kind for the header; UNKNOWN or no verdict means no label. */
  kind: 'TRADER' | 'SHILLER' | null;
  verdict: { level: Level; score: number; headline: I18n } | null;
  /** 30-day PnL chart and total (USD). */
  pnl: { usd: number; series: [number, number][] } | null;
  /** Rows under the chart: Win rate, Funded by, Rug deployers, Past calls, You. */
  lines: Line[];
};

const v = (key: string, params: I18n['params'] = {}): I18n => ({ key, params });

/** Rows built only from the fields that are present; `label` is the i18n key of the caption, `value` is the I18n of the value. */
export function walletView(w: W): WalletView {
  const lines: Line[] = [];
  const p = w.pnl30d;
  if (p?.winRate != null) lines.push({ key: 'win', label: 'wallet_xray.extra.win', value: v('wallet_xray.extra.win_value', { pct: Math.round(p.winRate * 100), trades: p.trades }), tone: 'ink' });
  const f = w.fundedBy;
  if (f) lines.push({ key: 'funded', label: 'wallet_xray.extra.funded', value: f.label ?? v(`wallet_xray.extra.funded.${f.kind}`), tone: f.kind === 'deployer' ? 'danger' : 'ink' });
  const rug = w.rugDeployerTransfers;
  if (rug != null) lines.push({ key: 'rug', label: 'wallet_xray.extra.rug', value: rug === 0 ? v('wallet_xray.extra.rug_none') : v('wallet_xray.extra.rug_n', { n: rug }), tone: rug === 0 ? 'ink' : 'danger' });
  const pc = w.pastCalls;
  if (pc && pc.total > 0) lines.push({ key: 'past', label: 'wallet_xray.extra.past', value: v('wallet_xray.extra.past_value', { held: pc.stillHeld, total: pc.total }), tone: 'ink' });
  const y = w.viewer;
  if (y) {
    const [a, b] = y.sharedTokens.map((s) => (s.symbol ? `$${s.symbol}` : ellipsify(s.mint)));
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
