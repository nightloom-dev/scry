import { type ReactNode, useState } from 'react';
import { Pressable, View } from 'react-native';

import { t } from '../i18n';

import { Glyph } from './badge';
import { toneShape } from './badge-view';
import { Icon } from './icons';
import { Text } from './text';
import { color, space } from './tokens';

/**
 * Строка факта (Components: Fact row with source): глиф тяжести (■ danger, ▲ caution, ● clean) и подпись label слева, значение data справа (тон — обычный/caution/danger),
 * кнопка «i» 44x44 раскрывает источник body-sm. Строки склеены линиями 1 px; нижнюю линию списка рисует родитель (`FactList`).
 * Без `source` — строка без «i» (Incident, Exit, Receipt); `onPressValue` делает значение ссылкой (подчёркнуто, ink).
 */
export function FactRow({ label, value, tone = 'ink', source, onPressValue, testID }: { label: string; value?: string; tone?: keyof typeof color; source?: string; onPressValue?: () => void; testID?: string }) {
  const [open, setOpen] = useState(false);
  const shape = toneShape(tone);
  return (
    <View style={{ borderTopColor: color.line, borderTopWidth: 1 }} testID={testID}>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3], minHeight: 44 }}>
        {shape ? <Glyph shape={shape} tone={tone} /> : null}
        {value ? (
          <>
            <Text style={{ flexShrink: 1 }} tone="inkFaint" variant="label">{label}</Text>
            <View style={{ flex: 1 }} />
            <Text
              accessibilityRole={onPressValue ? 'link' : undefined}
              onPress={onPressValue}
              style={[{ flexShrink: 1, textAlign: 'right' }, onPressValue ? { borderBottomColor: color[tone], borderBottomWidth: 1 } : null]}
              tone={tone}
              variant="data"
            >
              {value}
            </Text>
          </>
        ) : (
          <Text style={{ flex: 1, paddingVertical: space[2] }} tone={tone} variant="bodySm">{label}</Text>
        )}
        {source ? (
          <Pressable
            accessibilityLabel={t('ui.source_of', { name: label })}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            onPress={() => setOpen(!open)}
            style={{ alignItems: 'center', height: 44, justifyContent: 'center', marginRight: -space[3], width: 44 }}
          >
            <Icon name="info" size={16} tone={open ? 'ink' : 'inkFaint'} />
          </Pressable>
        ) : null}
      </View>
      {open && source ? <Text style={{ paddingBottom: space[3] }} tone="inkMuted" variant="bodySm">{source}</Text> : null}
    </View>
  );
}

/** Контейнер строк факта: замыкающая линия снизу. */
export function FactList({ children }: { children: ReactNode }) {
  return <View style={{ borderBottomColor: color.line, borderBottomWidth: 1 }}>{children}</View>;
}

/** Строка 44 dp: подпись label слева, значение (children) справа; строки склеены линиями 1 px. */
export function LabelRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[4], justifyContent: 'space-between', minHeight: 44 }}>
      <Text style={{ flexShrink: 1 }} tone="inkFaint" variant="label">{label}</Text>
      {children}
    </View>
  );
}
