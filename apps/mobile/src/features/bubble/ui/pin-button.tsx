import type { Level } from '@scry/shared'
import { useEffect } from 'react'
import { Button } from 'heroui-native/button'
import { useToast } from 'heroui-native/toast'

import { t } from '@/lib/i18n'
import { getPins, isBubbleEnabled, setPins, usePins } from '../data-access/bubble-store'
import { refreshPin, togglePin } from '../util/pins'

/** §4.6 п.4 Pin: закрепляет токен в пузыре (≤5), повторное нажатие открепляет. */
export function PinButton({ mint, symbol, level }: { mint: string; symbol: string; level: Level }) {
  const pins = usePins()
  const { toast } = useToast()
  const pinned = pins.some((p) => p.mint === mint)
  useEffect(() => {
    const cur = getPins()
    const next = refreshPin(cur, mint, level)
    if (next !== cur) setPins(next)
  }, [pins, mint, level])
  const onPress = () => {
    const r = togglePin(pins, { mint, level, incidentLevel: 0, symbol })
    if (r.action === 'full') return toast.show({ label: t('pin.full'), variant: 'danger' })
    setPins(r.pins)
    if (r.action === 'pinned' && !isBubbleEnabled()) toast.show({ label: t('pin.enable_hint') })
  }
  return (
    <Button onPress={onPress} testID="pin-button" variant="secondary">
      <Button.Label>{t(pinned ? 'pin.unpin' : 'pin.pin')}</Button.Label>
    </Button>
  )
}
