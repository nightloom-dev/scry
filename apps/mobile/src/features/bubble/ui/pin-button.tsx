import type { Level } from '@scry/shared'
import { useEffect } from 'react'

import { ActionTile } from '@/lib/ui/action-tile'
import { t } from '@/lib/i18n'
import { getPins, isBubbleEnabled, setPins, usePins } from '../data-access/bubble-store'
import { refreshPin, togglePin } from '../util/pins'

/** §4.6 п.4 Pin: закрепляет токен в пузыре (≤5), повторное нажатие открепляет. Подсказки (полный пузырь, включить пузырь) — через onNotice. */
export function PinButton({ mint, symbol, level, onNotice, compact }: { mint: string; symbol: string; level: Level; onNotice?: (text: string, danger?: boolean) => void; compact?: boolean }) {
  const pins = usePins()
  const pinned = pins.some((p) => p.mint === mint)
  useEffect(() => {
    const cur = getPins()
    const next = refreshPin(cur, mint, level)
    if (next !== cur) setPins(next)
  }, [pins, mint, level])
  const onPress = () => {
    const r = togglePin(pins, { mint, level, incidentLevel: 0, symbol })
    if (r.action === 'full') return onNotice?.(t('pin.full'), true)
    setPins(r.pins)
    onNotice?.(r.action === 'pinned' && !isBubbleEnabled() ? t('pin.enable_hint') : '')
  }
  const label = t(pinned ? 'xray.action.unpin' : 'xray.action.pin')
  return <ActionTile shortLabel={compact ? label : undefined} icon="pin" label={label} onPress={onPress} testID="pin-button" />
}
