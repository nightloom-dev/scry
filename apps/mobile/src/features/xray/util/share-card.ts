// Чистая логика картинки для шаринга (§4.11, docs/design/v2/ShareImage.dc.html).
import type { Fact } from '@scry/shared';

import type { color } from '../../../lib/ui/tokens';

// Месяцы английские осознанно: это UTC-штамп в моно-шапке, одинаковый для всех языков.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** Время проверки в шапке: «12 Dec 2026 · 14:02 UTC». Не дата — исходная строка (видно, а не падаем). */
export function formatCheckedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} · ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

const FACT_TONE: Record<Fact['severity'], keyof typeof color> = { critical: 'danger', warn: 'caution', info: 'ink', positive: 'clean' };

/** Цвет значения строки факта по серьёзности (цвет дублируется текстом самого факта, §11.5). */
export const factTone = (severity: Fact['severity']) => FACT_TONE[severity];

/** Путь квитанции без origin для картинки («/r/<id>»); в EXTRA_TEXT уходит полный URL. */
export const receiptPath = (url: string) => url.replace(/^https?:\/\/[^/]+/, '');
