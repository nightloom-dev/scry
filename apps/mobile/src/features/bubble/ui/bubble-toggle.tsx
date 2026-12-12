import { Switch, Text, View } from 'react-native'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { t } from '@/lib/i18n'
import { setBubbleEnabled, useBubbleEnabled } from '../data-access/bubble-store'

/** Настройки §4.5: пузырь вкл/выкл. Без права overlay включение открывает системный экран; статус обновится при возврате. */
export function BubbleToggle() {
  const on = useBubbleEnabled()
  const { status, request } = usePermissions()
  const change = (next: boolean) => {
    setBubbleEnabled(next)
    if (next && status?.overlay !== 'granted') void request('overlay')
  }
  return (
    <View className="flex-row items-center justify-between gap-3">
      <View className="flex-1">
        <Text className="text-base font-semibold text-neutral-900 dark:text-white">{t('bubble.title')}</Text>
        <Text className="text-muted">{t('bubble.desc')}</Text>
      </View>
      <Switch accessibilityLabel={t('bubble.title')} onValueChange={change} testID="bubble-toggle" value={on && status?.overlay === 'granted'} />
    </View>
  )
}
