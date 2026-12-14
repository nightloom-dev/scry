import type { Fact } from '@scry/shared';
import { type ReactNode, useState } from 'react';
import { Pressable, View } from 'react-native';

import { t } from '../i18n';

import { Glyph } from './badge';
import { toneShape } from './badge-view';
import { Icon } from './icons';
import { Text } from './text';
import { color, space, typography } from './tokens';

const MIN_H = 48;
const GLYPH = 10;
/** Отступ, при котором одна строка текста lineHeight стоит по центру ряда MIN_H; при переносе глиф и «i» остаются у первой строки. */
const padFor = (lineHeight: number) => (MIN_H - lineHeight) / 2;
const SEVERITY_LEVEL = { critical: 'DANGER', warn: 'CAUTION' } as const;

/**
 * Строка факта (Components: Fact row with source): глиф тяжести (■ danger, ▲ caution, ● clean) и подпись label слева, значение data справа (тон — обычный/caution/danger),
 * кнопка «i» 48x48 раскрывает источник body-sm. Глиф выравнивается по первой строке подписи; `indent` резервирует место глифа (строка без глифа в одном списке с глифовыми).
 * `severity` (только у фактов вердикта) добавляет тяжесть в подпись для TalkBack («Danger: …»); у остальных строк (memo, PnL) подпись без неё. Строки склеены линиями 1 px; нижнюю линию списка рисует родитель (`FactList`).
 * Без `source` — строка без «i» (Incident, Exit, Receipt); `onPressValue` делает значение ссылкой (подчёркнуто, ink).
 */
export function FactRow({ label, value, tone = 'ink', source, onPressValue, indent = false, severity, testID }: { label: string; value?: string; tone?: keyof typeof color; source?: string; onPressValue?: () => void; indent?: boolean; severity?: Fact['severity']; testID?: string }) {
  const [open, setOpen] = useState(false);
  const shape = toneShape(tone);
  const level = severity === 'critical' || severity === 'warn' ? SEVERITY_LEVEL[severity] : null;
  const a11yLabel = level ? t('ui.fact_severity', { level: t(`xray.level.${level}`), name: label }) : undefined;
  const padLabel = padFor(typography.label.lineHeight ?? 16);
  const padBody = padFor(typography.bodySm.lineHeight ?? 20);
  return (
    <View style={{ borderTopColor: color.line, borderTopWidth: 1 }} testID={testID}>
      <View style={{ alignItems: 'flex-start', flexDirection: 'row', gap: space[3], minHeight: MIN_H }}>
        {shape ? <View style={{ paddingTop: (MIN_H - GLYPH) / 2 }}><Glyph shape={shape} tone={tone} /></View> : indent ? <View style={{ width: GLYPH }} /> : null}
        {value ? (
          <>
            <Text accessibilityLabel={a11yLabel} style={{ flexShrink: 1, paddingVertical: padLabel }} tone="inkFaint" variant="label">{label}</Text>
            <View style={{ flex: 1 }} />
            {/* Отступы — на обёртке: она и есть поле нажатия 48 dp, а подчёркивание ссылки (borderBottom) лежит под текстом. */}
            {onPressValue ? (
              <Pressable accessibilityRole="link" onPress={onPressValue} style={{ flexShrink: 1, paddingVertical: padBody }}>
                <Text style={{ borderBottomColor: color[tone], borderBottomWidth: 1, textAlign: 'right' }} tone={tone} variant="data">{value}</Text>
              </Pressable>
            ) : (
              <View style={{ flexShrink: 1, paddingVertical: padBody }}>
                <Text style={{ textAlign: 'right' }} tone={tone} variant="data">{value}</Text>
              </View>
            )}
          </>
        ) : (
          <Text accessibilityLabel={a11yLabel} style={{ flex: 1, paddingVertical: padBody }} tone={tone} variant="bodySm">{label}</Text>
        )}
        {source ? (
          <Pressable
            accessibilityLabel={t('ui.source_of', { name: label })}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            onPress={() => setOpen(!open)}
            style={{ alignItems: 'center', height: MIN_H, justifyContent: 'center', marginRight: -space[3], width: MIN_H }}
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
