// Статус SKR в настройках (§9.5): ликвидный баланс и ссылка на стейк.
export const STAKE_URL = 'https://stake.solanamobile.com';

/** Атомы -> «1234.5» (до 4 знаков, без хвостовых нулей; округление вниз). */
export function formatSkr(atoms: string, decimals: number): string {
  const n = BigInt(atoms);
  const base = 10n ** BigInt(decimals);
  const frac = ((n % base) * 10_000n) / base;
  const f = frac.toString().padStart(4, '0').replace(/0+$/, '');
  return `${n / base}${f ? `.${f}` : ''}`;
}
