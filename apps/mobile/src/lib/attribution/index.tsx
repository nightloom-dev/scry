import { COINGECKO_ATTRIBUTION_URL } from '@scry/shared';
import { t } from '../i18n';
import { Linking, Pressable, Text, View } from 'react-native';

const pill = 'self-start rounded-full bg-neutral-100 px-3 py-1 dark:bg-neutral-800';

// §4.13: обязателен на каждой поверхности с рыночными данными. Логотип Brand Kit — ponytail: добавить ассет позже.
export function CoinGeckoAttribution({ variant = 'inline' }: { variant?: 'inline' | 'badge' | 'footer' }) {
  const box = variant === 'badge' ? pill : variant === 'footer' ? 'items-center py-3' : '';
  return (
    <Pressable accessibilityRole="link" className={box} onPress={() => void Linking.openURL(COINGECKO_ATTRIBUTION_URL)}>
      <Text className="text-xs text-neutral-500 dark:text-neutral-400">{t('attribution.coingecko')}</Text>
    </Pressable>
  );
}

// §4.13: рядом с вердиктом, скором, «коэффициентом выхода», «спасено $X», метками Crowd Radar.
export function ComputedBySCRY() {
  return (
    <View className={pill}>
      <Text className="text-xs text-neutral-500 dark:text-neutral-400">{t('attribution.computed_by_scry')}</Text>
    </View>
  );
}
