import { COINGECKO_ATTRIBUTION_URL } from '@scry/shared';
import { Image, Linking, Pressable, View } from 'react-native';

import { t } from '../i18n';
import { OutlineBadge } from '../ui/badge';
import { Text } from '../ui/text';
import { color, radius, space } from '../ui/tokens';

const open = () => void Linking.openURL(COINGECKO_ATTRIBUTION_URL);

// Required on every surface that shows market data.
// The logo is the CG-Lockup from the Brand Kit (white lettering; the app is dark only). Do not change the asset.
const LOGO_ASPECT = 2000 / 438;
/** Explicit width/height: aspectRatio did not work in a flexWrap row (the image rendered at 2000x438). */
export const logoSize = (height: number) => ({ height, width: Math.round(height * LOGO_ASPECT) });
export function CoinGeckoLogo({ height = space[4] }: { height?: number }) {
  return (
    <Image
      accessible={false}
      importantForAccessibility="no"
      resizeMode="contain"
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro needs a static require for bundled images
      source={require('@/assets/coingecko/CG-Lockup.png') as number}
      style={logoSize(height)}
    />
  );
}
const row = { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: space[2] } as const;
export function CoinGeckoAttribution({ variant = 'inline' }: { variant?: 'inline' | 'badge' | 'footer' }) {
  if (variant === 'badge') {
    return (
      <Pressable accessibilityRole="link" onPress={open} style={{ alignSelf: 'flex-start' }}>
        <OutlineBadge>
          <View style={row}>
            <CoinGeckoLogo />
            <Text tone="inkMuted" variant="label">{t('attribution.coingecko')}</Text>
          </View>
        </OutlineBadge>
      </Pressable>
    );
  }
  // footer: two nodes in a row, with "Powered by CoinGecko API" as a separate text (e2e looks for it whole, like "Computed by SCRY" in ScoreBlock).
  return (
    <Pressable accessibilityRole="link" hitSlop={space[3]} onPress={open}>
      {variant === 'footer' ? (
        <View style={row}>
          <CoinGeckoLogo />
          <Text tone="inkFaint" variant="label">{t('attribution.inline')}</Text>
          <Text tone="inkFaint" variant="label">{t('attribution.footer')}</Text>
        </View>
      ) : (
        <View style={row}>
          <CoinGeckoLogo />
          <Text tone="inkFaint" variant="label">{t('attribution.inline')}</Text>
        </View>
      )}
    </Pressable>
  );
}

// Placed next to the verdict, score, exit ratio, "Saved {usd}" and Crowd Radar labels.
export function ComputedBySCRY() {
  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: color.bg200, borderRadius: radius.sm, paddingHorizontal: space[2], paddingVertical: space[1] }}>
      <Text tone="inkMuted" variant="label">{t('attribution.computed_by_scry')}</Text>
    </View>
  );
}
