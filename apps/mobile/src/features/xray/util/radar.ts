// Crowd Radar в X-Ray (§9.2): сводка, право голоса, отправка голоса.
import type { XrayTokenResponse } from '@scry/shared';
type RadarSummary = NonNullable<XrayTokenResponse['radar']>;
import type { createApi } from '../../../lib/api/client';
import { SGT_MINTS_KEY } from '../../../lib/api/client';
import type { TokenStore } from '../../../lib/api/storage';
import { t } from '../../../lib/i18n';

export const RADAR_LABELS = ['danger', 'clone', 'safe'] as const;
export type RadarLabel = (typeof RADAR_LABELS)[number];

/** «Checked by 214 Seeker owners · 81% flagged rug risk»: доля — danger среди всех голосов; без голосов только число проверок. */
export function radarSummaryText(r: Pick<RadarSummary, 'sgtCheckers24h' | 'votes'>): string {
  const total = r.votes.danger + r.votes.clone + r.votes.safe;
  const head = t('xray.radar.summary', { n: r.sgtCheckers24h });
  return total ? head + t('xray.radar.flagged', { pct: Math.floor((r.votes.danger / total) * 100) }) : head;
}

/** Голосовать можно только с подтверждённым SGT (jwt_sgt); без него кнопок нет. */
export async function hasSgt(store: TokenStore): Promise<boolean> {
  try {
    const v: unknown = JSON.parse((await store.get(SGT_MINTS_KEY)) ?? '[]');
    return Array.isArray(v) && v.length > 0;
  } catch {
    return false;
  }
}

/** Один голос на (SGT, mint): повторная отправка с другой меткой перезаписывает на сервере. */
export const castVote = (api: ReturnType<typeof createApi>, mint: string, label: RadarLabel) =>
  api('radarVote', { body: { mint, label } });
