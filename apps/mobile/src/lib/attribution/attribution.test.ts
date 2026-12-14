import { COINGECKO_ATTRIBUTION_URL } from '@scry/shared';
import { describe, expect, it, vi } from 'vitest';

// The platform (react-native, react-native-svg) is mocked, not the behavior under test.
vi.mock('react-native', () => ({ Image: 'Image', Linking: { openURL: vi.fn() }, Pressable: 'Pressable', Text: 'Text', View: 'View' }));
vi.mock('react-native-svg', () => ({ default: 'Svg', Circle: 'Circle', Path: 'Path', Rect: 'Rect' }));

type El = { props: { onPress?: () => void; children?: unknown } };
/** All string nodes of the subtree in order (the logo is not a string and is not listed). */
const texts = (el: unknown): string[] => {
  if (typeof el === 'string') return [el];
  if (Array.isArray(el)) return el.flatMap(texts);
  const c = (el as El | null)?.props?.children;
  return c === undefined ? [] : texts(c);
};
/** Element type names of the subtree (functions by name): removing the logo fails the test. */
const types = (el: unknown): string[] => {
  if (Array.isArray(el)) return el.flatMap(types);
  const e = el as { type?: unknown; props?: { children?: unknown } } | null;
  if (!e || typeof e !== 'object') return [];
  const own = typeof e.type === 'function' ? e.type.name : String(e.type);
  return [own, ...types(e.props?.children)];
};
const text = (el: unknown) => texts(el).join('|');

describe('attribution', () => {
  it('CoinGecko badge: "Powered by CoinGecko API", a press opens COINGECKO_ATTRIBUTION_URL', async () => {
    const { Linking } = await import('react-native');
    const { CoinGeckoAttribution } = await import('./index');
    const el = CoinGeckoAttribution({ variant: 'badge' }) as unknown as El;
    expect(text(el)).toBe('Powered by CoinGecko API');
    el.props.onPress?.();
    expect(Linking.openURL).toHaveBeenCalledWith(COINGECKO_ATTRIBUTION_URL);
  });

  it('inline and footer render the CoinGecko attribution text', async () => {
    const { CoinGeckoAttribution } = await import('./index');
    expect(text(CoinGeckoAttribution({}))).toBe('Powered by CoinGecko API');
    expect(texts(CoinGeckoAttribution({ variant: 'footer' }))).toEqual(['Powered by CoinGecko API', '· Computed by SCRY']);
  });

  it('all variants render CoinGeckoLogo', async () => {
    const { CoinGeckoAttribution } = await import('./index');
    for (const variant of [undefined, 'badge', 'footer'] as const) expect(types(CoinGeckoAttribution({ variant }))).toContain('CoinGeckoLogo');
  });

  it('logoSize: numeric height and width from the asset's aspect ratio', async () => {
    const { logoSize } = await import('./index');
    expect(logoSize(16)).toEqual({ height: 16, width: Math.round((16 * 2000) / 438) });
  });

  it('ComputedBySCRY: label text', async () => {
    const { ComputedBySCRY } = await import('./index');
    expect(text(ComputedBySCRY())).toBe('Computed by SCRY, not a CoinGecko field');
  });
});
