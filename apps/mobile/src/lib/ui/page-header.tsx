import { Pressable, View } from 'react-native';

import { t } from '../i18n';

import { Icon } from './icons';
import { Blink } from './motion';
import { Text } from './text';
import { color, space } from './tokens';

/** Заголовок экрана: title слева, справа статус mono label с Blink-точкой (по умолчанию «Monitoring on»). */
export function PageHeader({ title, status, testID }: { title: string; status?: string | null; testID?: string }) {
  const text = status === undefined ? t('ui.monitoring_on') : status;
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', height: 32, justifyContent: 'space-between' }} testID={testID}>
      <Text accessibilityRole="header" variant="title">{title}</Text>
      {text ? (
        <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
          <Blink>
            <View style={{ backgroundColor: color.clean, borderRadius: 3, height: 6, width: 6 }} />
          </Blink>
          <Text tone="inkMuted" variant="label">{text}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Вариант с кнопкой «назад» и подписью по центру (X-RAY); зоны 44x44. */
export function BackHeader({ label, onBack, testID }: { label: string; onBack: () => void; testID?: string }) {
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', height: 44, justifyContent: 'space-between' }} testID={testID}>
      <Pressable accessibilityLabel={t('ui.back')} accessibilityRole="button" onPress={onBack} style={{ alignItems: 'center', height: 44, justifyContent: 'center', width: 44 }} testID={testID ? `${testID}-back` : undefined}>
        <Icon name="back" />
      </Pressable>
      <Text accessibilityRole="header" tone="inkMuted" variant="label">{label}</Text>
      <View style={{ height: 44, width: 44 }} />
    </View>
  );
}
