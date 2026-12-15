import type { ReactNode } from 'react';

import { PageHeader } from './page-header';
import { Screen } from './screen';
import { space } from './tokens';

/** Tab page: Screen + PageHeader (the native tab header is hidden), optional right node (`right`) or a status with a Blink dot (`status`). */
export function TabPage({ title, status, right, scrollKey, children }: { title: string; status?: string | null; right?: ReactNode; scrollKey?: string; children: ReactNode }) {
  return (
    <Screen bottomInset={false} scrollKey={scrollKey} topGap={space[4]}>
      <PageHeader right={right} status={status} title={title} />
      {children}
    </Screen>
  );
}
