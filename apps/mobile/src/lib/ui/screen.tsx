import { useNavigation, useRouter } from 'expo-router';
import { type ComponentRef, type ReactNode, useEffect, useRef } from 'react';
import { BackHandler, ScrollView, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BackHeader } from './page-header';
import { color, space } from './tokens';

/**
 * Screen page: bg-000 background, content stretches to full height (a bottom block with `marginTop: 'auto'` sticks to the edge).
 * `back` is the label: a BackHeader on top, going "back" (with no history, to home).
 * `onBack` replaces the default "back" (for in-screen steps that are not routes).
 * `topGap` is the gap under the status bar (tabs use 16), `bottomInset: false` drops the bottom gesture area (under the tab bar).
 * `scrollKey`: when it changes, scrolling returns to the top.
 * `scrollEndKey`: when it changes to a non-null value, scrolls to the end once (for example to the buy button below a long list).
 * `footer` is pinned to the bottom outside the scroll (with the bottom gesture area).
 * The route hides the system header.
 */
export function Screen({ children, back, onBack, right, footer, testID, topGap = space[2], bottomInset = true, scrollKey, scrollEndKey }: { scrollEndKey?: string | null; children: ReactNode; back?: string; onBack?: () => void; right?: ReactNode; footer?: ReactNode; testID?: string; topGap?: number; bottomInset?: boolean; scrollKey?: string }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const nav = useNavigation();
  const reduced = useReducedMotion();
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  // An in-screen step has no route, so hardware Back closes the step instead of leaving the screen.
  useEffect(() => {
    if (!onBack) return;
    // Tabs stay mounted, so only the focused screen may take Back.
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!nav.isFocused()) return false;
      onBack();
      return true;
    });
    return () => sub.remove();
  }, [onBack, nav]);
  // A scrollKey change (a preview or a sign result appeared) scrolls back to the start, otherwise the block above the list stays off-screen.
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
  // bg-000 backing of inset-top height: when scrolling, content does not slide under the transparent status bar.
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
