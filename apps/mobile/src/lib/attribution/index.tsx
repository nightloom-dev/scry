import { COINGECKO_ATTRIBUTION_URL } from '@scry/shared';
import { Image, Linking, Pressable, View } from 'react-native';

import { t } from '../i18n';
import { OutlineBadge } from '../ui/badge';
import { Text } from '../ui/text';
import { color, radius, space } from '../ui/tokens';

const open = () => void Linking.openURL(COINGECKO_ATTRIBUTION_URL);

// §4.13: обязателен на каждой поверхности с рыночными данными. Вид — Components.dc.html.
// Логотип — CG-Lockup из Brand Kit (белая надпись, приложение только тёмное), ассет не менять.
const LOGO_ASPECT = 2000 / 438;
/** Явные width/height: aspectRatio в строке с flexWrap не сработал (картинка рисовалась 2000×438). */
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
  // footer: два узла в строке — «Powered by CoinGecko API» отдельным текстом (e2e ищет его целиком, как «Computed by SCRY» у ScoreBlock).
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

// §4.13: рядом с вердиктом, скором, «коэффициентом выхода», «спасено $X», метками Crowd Radar.
export function ComputedBySCRY() {
  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: color.bg200, borderRadius: radius.sm, paddingHorizontal: space[2], paddingVertical: space[1] }}>
      <Text tone="inkMuted" variant="label">{t('attribution.computed_by_scry')}</Text>
    </View>
  );
}
