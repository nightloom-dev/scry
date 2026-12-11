import { describe, expect, it } from 'vitest';

// Компоненты RN в node не рендерим: проверяем только экспорт исходника (grep), без импорта react-native.
import { readFileSync } from 'node:fs';

describe('attribution', () => {
  it('экспортирует CoinGeckoAttribution и ComputedBySCRY', () => {
    const src = readFileSync(new URL('./index.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/export function CoinGeckoAttribution/);
    expect(src).toMatch(/export function ComputedBySCRY/);
    expect(src).toMatch(/COINGECKO_ATTRIBUTION_URL/);
  });
});
