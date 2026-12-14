import { useRouter } from 'expo-router';
import { type ComponentRef, type ReactNode, useEffect, useRef } from 'react';
import { ScrollView, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BackHeader } from './page-header';
import { color, space } from './tokens';

/**
 * Страница экрана макета v2: фон bg-000, поля 24, контент растягивается на высоту (низ с `marginTop: 'auto'` прижимается к краю).
 * `back` — подпись: сверху BackHeader со сдвигом макета (−12 по бокам, −10 сверху) и переходом «назад» (нет истории — на главную).
 * `onBack` replaces the default «back» (for in-screen steps that are not routes).
 * `topGap` — отступ под статус-баром (вкладки — 16), `bottomInset: false` — без нижней зоны жестов (под таб-баром).
 * `scrollKey` — при смене прокрутка уходит наверх.
 * `scrollEndKey` — when it changes to a non-null value, scrolls to the end once (for example to the buy button below a long list).
 * `footer` — закреплён внизу вне прокрутки (с нижней зоной жестов).
 * Системную шапку маршрут скрывает.
 */
export function Screen({ children, back, onBack, right, footer, testID, topGap = space[2], bottomInset = true, scrollKey, scrollEndKey }: { scrollEndKey?: string | null; children: ReactNode; back?: string; onBack?: () => void; right?: ReactNode; footer?: ReactNode; testID?: string; topGap?: number; bottomInset?: boolean; scrollKey?: string }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const reduced = useReducedMotion();
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  // Смена scrollKey (появился предпросмотр или итог подписи) возвращает к началу: иначе блок над списком остаётся за кадром.
  useEffect(() => { if (scrollKey) ref.current?.scrollTo({ y: 0, animated: !reduced }); }, [scrollKey]);
  // The content grows after the key changes (the quote lays out), so scroll again on the next size change as well.
  const pendingEnd = useRef(false);
  useEffect(() => { if (scrollEndKey) { pendingEnd.current = true; ref.current?.scrollToEnd({ animated: !reduced }); } }, [scrollEndKey]);
  const scroll = (
    <ScrollView
      contentContainerStyle={{ flexGrow: 1, paddingBottom: (bottomInset && !footer ? Math.max(insets.bottom, space[2]) : 0) + space[6], paddingHorizontal: space[6], paddingTop: insets.top + topGap }}
      keyboardShouldPersistTaps="handled"
      onContentSizeChange={() => { if (pendingEnd.current) { pendingEnd.current = false; ref.current?.scrollToEnd({ animated: !reduced }); } }}
      ref={ref}
      style={{ backgroundColor: color.bg000, flex: 1 }}
      testID={footer ? undefined : testID}
    >
      {back ? (
        <View style={{ marginHorizontal: -space[3], marginTop: -10 }}>
          <BackHeader label={back} onBack={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))} right={right} testID={testID ? `${testID}-header` : undefined} />
        </View>
      ) : null}
      {children}
    </ScrollView>
  );
  // Подложка bg-000 высотой inset-top: при прокрутке контент не лезет под прозрачный статус-бар.
  const statusBackdrop = <View pointerEvents="none" style={{ backgroundColor: color.bg000, height: insets.top, left: 0, position: 'absolute', right: 0, top: 0 }} />;
  if (!footer) {
    return (
      <View style={{ backgroundColor: color.bg000, flex: 1 }}>
        {scroll}
        {statusBackdrop}
      </View>
    );
  }
  return (
    <View style={{ backgroundColor: color.bg000, flex: 1 }} testID={testID}>
      {scroll}
      {statusBackdrop}
      <View style={{ paddingBottom: Math.max(insets.bottom, space[2]) + space[4], paddingHorizontal: space[6], paddingTop: space[3] }}>{footer}</View>
    </View>
  );
}
