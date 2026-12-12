import { COINGECKO_ATTRIBUTION_URL } from '@scry/shared';
import { describe, expect, it, vi } from 'vitest';

// Мокается платформа (react-native, react-native-svg), не проверяемое поведение.
vi.mock('react-native', () => ({ Linking: { openURL: vi.fn() }, Pressable: 'Pressable', Text: 'Text', View: 'View' }));
vi.mock('react-native-svg', () => ({ default: 'Svg', Circle: 'Circle', Path: 'Path', Rect: 'Rect' }));

type El = { props: { onPress?: () => void; children?: unknown } };
/** Строка из первого вложенного текстового элемента (Pressable > [OutlineBadge >] Text > строка). */
const text = (el: unknown): unknown => {
  const c = (el as El).props.children;
  return typeof c === 'string' ? c : text(c);
};

describe('attribution', () => {
  it('CoinGecko badge: «Powered by CoinGecko API», нажатие открывает COINGECKO_ATTRIBUTION_URL', async () => {
    const { Linking } = await import('react-native');
    const { CoinGeckoAttribution } = await import('./index');
    const el = CoinGeckoAttribution({ variant: 'badge' }) as unknown as El;
    expect(text(el)).toBe('Powered by CoinGecko API');
    el.props.onPress?.();
    expect(Linking.openURL).toHaveBeenCalledWith(COINGECKO_ATTRIBUTION_URL);
  });

  it('CoinGecko inline и footer: тексты макета', async () => {
    const { CoinGeckoAttribution } = await import('./index');
    expect(text(CoinGeckoAttribution({}))).toBe('Powered by CoinGecko API');
    const footer = CoinGeckoAttribution({ variant: 'footer' }) as unknown as { props: { children: { props: { children: { props: { children: string } }[] } } } };
    expect(footer.props.children.props.children.map((n) => n.props.children)).toEqual(['Powered by CoinGecko API', '· Computed by SCRY']);
  });

  it('ComputedBySCRY: текст пометки', async () => {
    const { ComputedBySCRY } = await import('./index');
    expect(text(ComputedBySCRY())).toBe('Computed by SCRY, not a CoinGecko field');
  });
});
