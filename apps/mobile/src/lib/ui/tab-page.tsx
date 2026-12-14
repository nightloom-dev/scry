import type { ReactNode } from 'react';

import { PageHeader } from './page-header';
import { Screen } from './screen';
import { space } from './tokens';

/** Страница вкладки по макету: Screen + шапка PageHeader (нативная шапка вкладки скрыта), справа необязательный узел (`right`) или статус с Blink-точкой (`status`). */
export function TabPage({ title, status, right, scrollKey, children }: { title: string; status?: string | null; right?: ReactNode; scrollKey?: string; children: ReactNode }) {
  return (
    <Screen bottomInset={false} scrollKey={scrollKey} topGap={space[4]}>
      <PageHeader right={right} status={status} title={title} />
      {children}
    </Screen>
  );
}
