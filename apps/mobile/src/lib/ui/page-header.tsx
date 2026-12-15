import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { t } from '../i18n';

import { Icon } from './icons';
import { BlinkDot } from './motion';
import { Text } from './text';
import { space } from './tokens';

/** Заголовок экрана: title слева, справа статус mono label с Blink-точкой (задаёт экран). */
export function PageHeader({ title, status, right, testID }: { title: string; status?: string | null; right?: ReactNode; testID?: string }) {
  return (
    <View style={{ alignItems: 'center', columnGap: space[3], flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', minHeight: 32, rowGap: space[2] }} testID={testID}>
      <Text accessibilityRole="header" variant="title">{title}</Text>
      {right ?? (status ? (
        <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
          <BlinkDot />
          <Text tone="inkMuted" variant="label">{status}</Text>
        </View>
      ) : null)}
    </View>
  );
}

/** Вариант с кнопкой «назад» и подписью по центру (X-RAY, Drill); зоны 48x48, справа необязательный узел (`right`, например DEVNET). */
export function BackHeader({ label, onBack, right, testID }: { label: string; onBack: () => void; right?: ReactNode; testID?: string }) {
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', height: 48, justifyContent: 'space-between' }} testID={testID}>
      <Pressable accessibilityLabel={t('ui.back')} accessibilityRole="button" onPress={onBack} style={{ alignItems: 'center', height: 48, justifyContent: 'center', width: 48 }} testID={testID ? `${testID}-back` : undefined}>
        <Icon name="back" />
      </Pressable>
      <Text accessibilityRole="header" tone="inkMuted" variant="label">{label}</Text>
      {right ?? <View style={{ height: 48, width: 48 }} />}
    </View>
  );
}
