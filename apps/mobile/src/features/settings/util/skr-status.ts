// SKR status in Settings: the liquid balance and a link to staking.
export const STAKE_URL = 'https://stake.solanamobile.com';

/** Atoms -> "1234.5" (up to 4 decimals, no trailing zeros, rounded down). */
export function formatSkr(atoms: string, decimals: number): string {
  const n = BigInt(atoms);
  const base = 10n ** BigInt(decimals);
  const frac = ((n % base) * 10_000n) / base;
  const f = frac.toString().padStart(4, '0').replace(/0+$/, '');
  return `${n / base}${f ? `.${f}` : ''}`;
}
