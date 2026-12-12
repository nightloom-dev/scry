// Чистая логика картинки для шаринга (§4.11, docs/design/v2/ShareImage.dc.html).
import type { Fact } from '@scry/shared';

import { formatUtcClock, formatUtcDate } from '../../../lib/format';
import type { color } from '../../../lib/ui/tokens';

/** Время проверки в шапке: «12 Dec 2026 · 14:02 UTC». Не дата — исходная строка (видно, а не падаем). */
export function formatCheckedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  // Месяц английский осознанно: UTC-штамп в моно-шапке одинаков для всех языков.
  return `${formatUtcDate(iso, true, 'en-GB')} · ${formatUtcClock(iso).slice(0, 5)} UTC`;
}

const FACT_TONE: Record<Fact['severity'], keyof typeof color> = { critical: 'danger', warn: 'caution', info: 'ink', positive: 'clean' };

/** Цвет значения строки факта по серьёзности (цвет дублируется текстом самого факта, §11.5). */
export const factTone = (severity: Fact['severity']) => FACT_TONE[severity];

/** Путь квитанции без origin для картинки («/r/<id>»); в EXTRA_TEXT уходит полный URL. */
export const receiptPath = (url: string) => url.replace(/^https?:\/\/[^/]+/, '');
