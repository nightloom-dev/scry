import { COINGECKO_ATTRIBUTION_URL } from '@scry/shared';
import { describe, expect, it, vi } from 'vitest';

// Мокается платформа (react-native, react-native-svg), не проверяемое поведение.
vi.mock('react-native', () => ({ Image: 'Image', Linking: { openURL: vi.fn() }, Pressable: 'Pressable', Text: 'Text', View: 'View' }));
vi.mock('react-native-svg', () => ({ default: 'Svg', Circle: 'Circle', Path: 'Path', Rect: 'Rect' }));

type El = { props: { onPress?: () => void; children?: unknown } };
/** Все строки-узлы поддерева по порядку (логотип — не строка, в список не попадает). */
const texts = (el: unknown): string[] => {
  if (typeof el === 'string') return [el];
  if (Array.isArray(el)) return el.flatMap(texts);
  const c = (el as El | null)?.props?.children;
  return c === undefined ? [] : texts(c);
};
/** Имена типов элементов поддерева (функции — по name): удаление логотипа роняет тест. */
const types = (el: unknown): string[] => {
  if (Array.isArray(el)) return el.flatMap(types);
  const e = el as { type?: unknown; props?: { children?: unknown } } | null;
  if (!e || typeof e !== 'object') return [];
  const own = typeof e.type === 'function' ? e.type.name : String(e.type);
  return [own, ...types(e.props?.children)];
};
const text = (el: unknown) => texts(el).join('|');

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
    expect(texts(CoinGeckoAttribution({ variant: 'footer' }))).toEqual(['Powered by CoinGecko API', '· Computed by SCRY']);
  });

  it('все варианты рендерят CoinGeckoLogo', async () => {
    const { CoinGeckoAttribution } = await import('./index');
    for (const variant of [undefined, 'badge', 'footer'] as const) expect(types(CoinGeckoAttribution({ variant }))).toContain('CoinGeckoLogo');
  });

  it('CoinGeckoLogo: числовые height и width по пропорциям ассета', async () => {
    const { CoinGeckoLogo } = await import('./index');
    const img = CoinGeckoLogo({ height: 16 }) as unknown as { props: { style: { height: number; width: number } } };
    expect(img.props.style.height).toBe(16);
    expect(img.props.style.width).toBe(Math.round((16 * 2000) / 438));
  });

  it('ComputedBySCRY: текст пометки', async () => {
    const { ComputedBySCRY } = await import('./index');
    expect(text(ComputedBySCRY())).toBe('Computed by SCRY, not a CoinGecko field');
  });
});
