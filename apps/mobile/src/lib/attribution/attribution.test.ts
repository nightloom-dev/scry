import { COINGECKO_ATTRIBUTION_URL } from '@scry/shared';
import { describe, expect, it, vi } from 'vitest';

// Мокается платформа (react-native), не проверяемое поведение.
vi.mock('react-native', () => ({ Linking: { openURL: vi.fn() }, Pressable: 'Pressable', Text: 'Text', View: 'View' }));

type El = { props: { onPress?: () => void; children?: unknown } };
const text = (el: El): unknown => (el.props.children as El).props.children;

describe('attribution', () => {
  it('CoinGecko: текст и нажатие открывает COINGECKO_ATTRIBUTION_URL', async () => {
    const { Linking } = await import('react-native');
    const { CoinGeckoAttribution } = await import('./index');
    const el = CoinGeckoAttribution({}) as unknown as El;
    expect(text(el)).toBe('Powered by CoinGecko API');
    el.props.onPress?.();
    expect(Linking.openURL).toHaveBeenCalledWith(COINGECKO_ATTRIBUTION_URL);
  });

  it('ComputedBySCRY: текст пометки', async () => {
    const { ComputedBySCRY } = await import('./index');
    expect(text(ComputedBySCRY() as unknown as El)).toBe('Computed by SCRY, not a CoinGecko field');
  });
});
