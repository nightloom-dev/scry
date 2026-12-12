import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PageHeader } from './page-header';
import { color, space } from './tokens';

/** Страница вкладки по макету: фон bg-000, поля 24, шапка PageHeader (нативная шапка вкладки скрыта), справа необязательный узел. */
export function TabPage({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  const { top } = useSafeAreaInsets();
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: space[6], paddingHorizontal: space[6], paddingTop: top + space[4] }} keyboardShouldPersistTaps="handled" style={{ backgroundColor: color.bg000, flex: 1 }}>
      <View>
        <PageHeader title={title} />
        {right ? <View style={{ alignItems: 'center', bottom: 0, justifyContent: 'center', position: 'absolute', right: 0, top: 0 }}>{right}</View> : null}
      </View>
      {children}
    </ScrollView>
  );
}
