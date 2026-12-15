// Crowd Radar in X-Ray: the summary, SGT presence, casting a vote.
import { RadarVoteRequest, type XrayTokenResponse } from '@scry/shared';
import type { createApi } from '../../../lib/api/client';
import { t } from '../../../lib/i18n';

type RadarSummary = NonNullable<XrayTokenResponse['radar']>;

export const RADAR_LABELS = RadarVoteRequest.shape.label.options;
export type RadarLabel = (typeof RADAR_LABELS)[number];

/** Total Crowd Radar votes. */
export const radarTotal = (r: Pick<RadarSummary, 'votes'>) => r.votes.danger + r.votes.clone + r.votes.safe;

/** "Checked by 214 Seeker owners · 81% flagged rug risk": the percentage is the danger votes among all votes; with no votes only the check count is shown. */
export function radarSummaryText(r: Pick<RadarSummary, 'sgtCheckers24h' | 'votes'>): string {
  const total = radarTotal(r);
  return total ? t('xray.radar.summary', { n: r.sgtCheckers24h, pct: Math.floor((r.votes.danger / total) * 100) }) : t('xray.radar.checked', { n: r.sgtCheckers24h });
}


/** One vote per (SGT or wallet, mint): resending with a different label overwrites it on the server. */
export const castVote = (api: ReturnType<typeof createApi>, mint: string, label: RadarLabel) =>
  api('radarVote', { body: { mint, label } });

/** Note under the buttons (ADR-0019): a hint before voting without an SGT, "unweighted" after weighted:false, otherwise nothing. */
export function radarNote(o: { signedIn: boolean; sgt?: boolean; voted: boolean; weighted: boolean }): 'hint' | 'unweighted' | null {
  if (!o.signedIn) return null;
  if (o.voted) return o.weighted ? null : 'unweighted';
  return o.sgt === false ? 'hint' : null;
}

/** The same label is not sent again: one vote per (SGT or wallet, mint), and changing the label overwrites it. */
export const shouldSendVote = (label: RadarLabel, voted?: RadarLabel) => label !== voted;
