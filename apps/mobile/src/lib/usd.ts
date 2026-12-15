// USD amounts without dependencies: used by both `format` and `t()` (i18n cannot import format: import cycle).
export const fmt = (n: number, o: Intl.NumberFormatOptions) => n.toLocaleString('en-US', o);

/** Amounts: 2 decimals, minus sign before `$`. */
export const formatUsd = (n: number | null, digits = 2) =>
  n === null ? '-' : `${n < 0 ? '−' : ''}$${fmt(Math.abs(n), { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

/** Short amount for verdict phrases: 18000 -> $18K, 1234567 -> $1.2M, 950 -> $950, 999.6 -> $1K, 0.5 -> $0.50. */
export function formatUsdShort(n: number): string {
  const abs = Math.abs(n);
  if (abs < 1 || Math.round(abs) < 1000) return formatUsd(n, abs < 1 ? 2 : 0);
  let v = abs / 1000;
  let unit = 'K';
  for (const next of ['M', 'B']) {
    if (Math.round(v * 10) / 10 < 1000) break;
    v /= 1000;
    unit = next;
  }
  return `${n < 0 ? '−' : ''}$${Math.round(v * 10) / 10}${unit}`;
}
