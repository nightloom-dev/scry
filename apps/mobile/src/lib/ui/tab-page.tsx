import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PageHeader } from './page-header';
import { color, space } from './tokens';

/** Страница вкладки по макету: фон bg-000, поля 24, шапка PageHeader (нативная шапка вкладки скрыта), справа необязательный узел (`right`) или статус с Blink-точкой (`status`). */
export function TabPage({ title, status, right, children }: { title: string; status?: string | null; right?: ReactNode; children: ReactNode }) {
  const { top } = useSafeAreaInsets();
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: space[6], paddingHorizontal: space[6], paddingTop: top + space[4] }} keyboardShouldPersistTaps="handled" style={{ backgroundColor: color.bg000, flex: 1 }}>
      <PageHeader right={right} status={status} title={title} />
      {children}
    </ScrollView>
  );
}
