import { Switch, Text, View } from 'react-native'

import { t } from '@/lib/i18n'
import { ScryNative } from '../../../../modules/scry-native'
import { setBubbleEnabled, useBubbleEnabled } from '../data-access/bubble-store'

const overlayGranted = async () => (await ScryNative.permissions.status().catch(() => null))?.overlay === 'granted'

/** Настройки §4.5: пузырь вкл/выкл. Включение без права overlay сначала запрашивает его. */
export function BubbleToggle() {
  const on = useBubbleEnabled()
  const change = async (next: boolean) => {
    if (next && !(await overlayGranted())) {
      await ScryNative.permissions.request('overlay').catch(() => {})
      if (!(await overlayGranted())) return
    }
    setBubbleEnabled(next)
  }
  return (
    <View className="flex-row items-center justify-between gap-3">
      <View className="flex-1">
        <Text className="text-base font-semibold text-neutral-900 dark:text-white">{t('bubble.title')}</Text>
        <Text className="text-muted">{t('bubble.desc')}</Text>
      </View>
      <Switch accessibilityLabel={t('bubble.title')} onValueChange={(v) => void change(v)} testID="bubble-toggle" value={on} />
    </View>
  )
}
