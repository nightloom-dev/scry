import { View } from 'react-native'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { t } from '@/lib/i18n'
import { Text } from '@/lib/ui/text'
import { Switch } from '@/lib/ui/controls'
import { color, font, space } from '@/lib/ui/tokens'
import { setBubbleEnabled, useBubbleEnabled } from '../data-access/bubble-store'

/** Settings: bubble on/off. Without the overlay permission, enabling opens the system screen; the status refreshes on return. */
export function BubbleToggle() {
  const on = useBubbleEnabled()
  const { status, request } = usePermissions()
  const change = (next: boolean) => {
    setBubbleEnabled(next)
    if (next && status?.overlay !== 'granted') void request('overlay')
  }
  return (
    <View style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[4], minHeight: 60, paddingVertical: space[2] }}>
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: font.semibold }}>{t('bubble.title')}</Text>
        <Text tone="inkMuted" variant="bodySm">{t('bubble.desc')}</Text>
      </View>
      <Switch label={t('bubble.title')} onChange={change} testID="bubble-toggle" value={on && status?.overlay === 'granted'} />
    </View>
  )
}
