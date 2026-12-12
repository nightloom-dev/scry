import type { ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { t } from '@/lib/i18n'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'

/** Каркас экрана онбординга по макету: фон bg-000, отступы 56/24/32 (под статус-бар). Контент прокручивается, футер прижат к низу экрана. */
export function OnboardingFrame({ header, children, footer }: { header: ReactNode; children?: ReactNode; footer?: ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <View style={{ backgroundColor: color.bg000, flex: 1 }}>
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingBottom: footer ? space[4] : insets.bottom + space[8], paddingHorizontal: space[6], paddingTop: insets.top + space[8] }}
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1 }}
      >
        {header}
        {children}
      </ScrollView>
      {footer ? <View style={{ paddingBottom: insets.bottom + space[8], paddingHorizontal: space[6] }}>{footer}</View> : null}
    </View>
  )
}

/** Верхняя строка шагов: подпись слева, «n / 3» справа; на шагах 2–3 под ней — три сегмента (текущий и пройденные — ink). */
export function StepHeader({ step, bar = true }: { step: 1 | 2 | 3; bar?: boolean }) {
  return (
    <>
      <View style={{ alignItems: 'center', flexDirection: 'row', height: 16, justifyContent: 'space-between' }}>
        <Text tone="inkFaint" variant="label">{t('onboarding.tagline')}</Text>
        <Text tone="inkMuted" variant="label">{t('onboarding.counter', { n: step })}</Text>
      </View>
      {bar ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', gap: space[1], marginTop: space[3] }}>
          {[1, 2, 3].map((i) => (
            <View key={i} style={{ backgroundColor: i <= step ? color.ink : color.line, flex: 1, height: 4 }} />
          ))}
        </View>
      ) : null}
    </>
  )
}
