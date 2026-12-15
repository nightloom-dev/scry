// Pure logic of the share image.
import type { Fact } from '@scry/shared';

import { formatUtcClock, formatUtcDate } from '../../../lib/format';
import type { color } from '../../../lib/ui/tokens';

/** Check time in the header: "12 Dec 2026 · 14:02 UTC". A value that is not a date is returned as is, so it stays visible instead of throwing. */
export function formatCheckedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  // The locale is pinned to en-GB on purpose: the UTC stamp in the mono header always has the `12 Dec 2026` form.
  return `${formatUtcDate(iso, true, 'en-GB')} · ${formatUtcClock(iso).slice(0, 5)} UTC`;
}

const FACT_TONE: Record<Fact['severity'], keyof typeof color> = { critical: 'danger', warn: 'caution', info: 'ink', positive: 'clean' };

/** Color of a fact row value by severity (the fact text repeats the meaning, so color is never the only signal). */
export const factTone = (severity: Fact['severity']) => FACT_TONE[severity];

/** Receipt path without the origin for the image ("/r/<id>"); EXTRA_TEXT gets the full URL. */
export const receiptPath = (url: string) => url.replace(/^https?:\/\/[^/]+/, '');
