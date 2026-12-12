import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BackHeader } from './page-header';
import { color, space } from './tokens';

/**
 * Страница экрана макета v2: фон bg-000, поля 24, контент растягивается на высоту (низ с `marginTop: 'auto'` прижимается к краю).
 * `back` — подпись: сверху BackHeader со сдвигом макета (−12 по бокам, −10 сверху) и переходом «назад» (нет истории — на главную).
 * `topGap` — отступ под статус-баром (вкладки — 16), `bottomInset: false` — без нижней зоны жестов (под таб-баром).
 * Системную шапку маршрут скрывает.
 */
export function Screen({ children, back, testID, topGap = space[2], bottomInset = true }: { children: ReactNode; back?: string; testID?: string; topGap?: number; bottomInset?: boolean }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  return (
    <ScrollView
      contentContainerStyle={{ flexGrow: 1, paddingBottom: (bottomInset ? Math.max(insets.bottom, space[2]) : 0) + space[6], paddingHorizontal: space[6], paddingTop: insets.top + topGap }}
      keyboardShouldPersistTaps="handled"
      style={{ backgroundColor: color.bg000, flex: 1 }}
      testID={testID}
    >
      {back ? (
        <View style={{ marginHorizontal: -space[3], marginTop: -10 }}>
          <BackHeader label={back} onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))} testID={testID ? `${testID}-header` : undefined} />
        </View>
      ) : null}
      {children}
    </ScrollView>
  );
}
