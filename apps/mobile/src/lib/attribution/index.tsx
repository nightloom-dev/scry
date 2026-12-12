import { COINGECKO_ATTRIBUTION_URL } from '@scry/shared';
import { Linking, Pressable, View } from 'react-native';

import { t } from '../i18n';
import { OutlineBadge } from '../ui/badge';
import { Text } from '../ui/text';
import { color, radius, space } from '../ui/tokens';

const open = () => void Linking.openURL(COINGECKO_ATTRIBUTION_URL);

// §4.13: обязателен на каждой поверхности с рыночными данными. Вид — Components.dc.html.
// Логотип Brand Kit пока текстом (scry-2zy).
export function CoinGeckoAttribution({ variant = 'inline' }: { variant?: 'inline' | 'badge' | 'footer' }) {
  if (variant === 'badge') {
    return (
      <Pressable accessibilityRole="link" onPress={open} style={{ alignSelf: 'flex-start' }}>
        <OutlineBadge>
          <Text tone="inkMuted" variant="label">{t('attribution.coingecko')}</Text>
        </OutlineBadge>
      </Pressable>
    );
  }
  // footer: два узла в строке — «Powered by CoinGecko API» отдельным текстом (e2e ищет его целиком, как «Computed by SCRY» у ScoreBlock).
  return (
    <Pressable accessibilityRole="link" hitSlop={space[3]} onPress={open}>
      {variant === 'footer' ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space[1] }}>
          <Text tone="inkFaint" variant="label">{t('attribution.inline')}</Text>
          <Text tone="inkFaint" variant="label">{t('attribution.footer')}</Text>
        </View>
      ) : (
        <Text tone="inkFaint" variant="label">{t('attribution.inline')}</Text>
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
