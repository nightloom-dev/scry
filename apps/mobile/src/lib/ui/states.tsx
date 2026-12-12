import { View } from 'react-native';

import { t } from '../i18n';

import { Glyph } from './badge';
import { Button } from './button';
import { Icon } from './icons';
import { Text } from './text';
import { color, font, radius, space } from './tokens';

type Action = { label: string; onPress: () => void; testID?: string };

/** Баннер прав (PermissionBanner макета): caution-треугольник, body-sm, кнопка Small справа. */
export function NoticeBanner({ text, action, testID }: { text: string; action: Action; testID?: string }) {
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ alignItems: 'center', backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, flexDirection: 'row', gap: space[3], minHeight: 52, paddingBottom: 6, paddingLeft: space[3], paddingRight: 6, paddingTop: 6 }}
      testID={testID}
    >
      <Glyph shape="triangle" tone="caution" />
      <Text style={{ flex: 1 }} variant="bodySm">{text}</Text>
      <Button label={action.label} onPress={action.onPress} small testID={action.testID} variant="secondary" />
    </View>
  );
}

/** Пустое состояние: иконка scan, title, body-sm, необязательная кнопка. */
export function EmptyState({ title, body, action, testID }: { title: string; body: string; action?: Action; testID?: string }) {
  return (
    <View style={{ alignItems: 'flex-start', paddingVertical: space[6] }} testID={testID}>
      <Icon name="scan" size={24} tone="inkFaint" />
      <Text style={{ fontFamily: font.semibold, marginTop: space[3] }}>{title}</Text>
      <Text style={{ marginTop: space[1] }} tone="inkMuted" variant="bodySm">{body}</Text>
      {action ? (
        <View style={{ alignItems: 'flex-start', marginTop: space[4] }}>
          <Button label={action.label} onPress={action.onPress} small testID={action.testID} variant="secondary" />
        </View>
      ) : null}
    </View>
  );
}

/** Ошибка загрузки: danger-квадрат + label, заголовок, пояснение, «Try again». */
export function ErrorState({ title, body, onRetry, label, retryLabel, testID }: { title: string; body: string; onRetry?: () => void; label?: string; retryLabel?: string; testID?: string }) {
  return (
    <View testID={testID}>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
        <Glyph shape="square" tone="danger" />
        <Text tone="danger" variant="label">{label ?? t('ui.error_label')}</Text>
      </View>
      <Text style={{ fontFamily: font.semibold, marginTop: space[2] }}>{title}</Text>
      <Text style={{ marginTop: space[1] }} tone="inkMuted" variant="bodySm">{body}</Text>
      {onRetry ? (
        <View style={{ alignItems: 'flex-start', marginTop: space[4] }}>
          <Button label={retryLabel ?? t('ui.try_again')} onPress={onRetry} small variant="secondary" />
        </View>
      ) : null}
    </View>
  );
}
