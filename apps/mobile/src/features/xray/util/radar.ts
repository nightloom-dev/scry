// Crowd Radar в X-Ray (§9.2): сводка, наличие SGT, отправка голоса.
import { RadarVoteRequest, type XrayTokenResponse } from '@scry/shared';
import type { createApi } from '../../../lib/api/client';
import { SGT_MINTS_KEY } from '../../../lib/api/client';
import type { TokenStore } from '../../../lib/api/storage';
import { t } from '../../../lib/i18n';

type RadarSummary = NonNullable<XrayTokenResponse['radar']>;

export const RADAR_LABELS = RadarVoteRequest.shape.label.options;
export type RadarLabel = (typeof RADAR_LABELS)[number];

/** Всего голосов Crowd Radar. */
export const radarTotal = (r: Pick<RadarSummary, 'votes'>) => r.votes.danger + r.votes.clone + r.votes.safe;

/** «Checked by 214 Seeker owners · 81% flagged rug risk»: доля — danger среди всех голосов (без голосов — только число проверок). */
export function radarSummaryText(r: Pick<RadarSummary, 'sgtCheckers24h' | 'votes'>): string {
  const total = radarTotal(r);
  return total ? t('xray.radar.summary', { n: r.sgtCheckers24h, pct: Math.floor((r.votes.danger / total) * 100) }) : t('xray.radar.checked', { n: r.sgtCheckers24h });
}

/** Плашка SGT (профиль): есть ли подтверждённый SGT. Голосу SGT не нужен (ADR-0019): без него голос записан, но weighted:false. */
export async function hasSgt(store: TokenStore): Promise<boolean> {
  try {
    const v: unknown = JSON.parse((await store.get(SGT_MINTS_KEY)) ?? '[]');
    return Array.isArray(v) && v.length > 0;
  } catch {
    return false;
  }
}

/** Один голос на (SGT или кошелёк, mint): повторная отправка с другой меткой перезаписывает на сервере. */
export const castVote = (api: ReturnType<typeof createApi>, mint: string, label: RadarLabel) =>
  api('radarVote', { body: { mint, label } });

/** Пометка под кнопками (ADR-0019): до голоса без SGT — подсказка, после weighted:false — «не учтён», иначе ничего. */
export function radarNote(o: { signedIn: boolean; sgt?: boolean; voted: boolean; weighted: boolean }): 'hint' | 'unweighted' | null {
  if (!o.signedIn) return null;
  if (o.voted) return o.weighted ? null : 'unweighted';
  return o.sgt === false ? 'hint' : null;
}

/** Повтор той же метки не отправляем: один голос на (SGT или кошелёк, mint), смена метки перезаписывает. */
export const shouldSendVote = (label: RadarLabel, voted?: RadarLabel) => label !== voted;
