import { useState } from 'react'

import { useGuards } from '@/features/guard/data-access/use-guards'
import { canCancel } from '@/features/guard/util/guard'
import { ScryNative } from '../../../../modules/scry-native'
import { XrayTokenCard } from '@/features/xray/ui/xray-card'

/** Направление guard→xray (INV-12): «уже под защитой» считает шторка, карточка X-Ray про guard не знает. Грузится lazy (scry-0ow.20). Компактная карточка; «Full X-Ray» раскрывает полную здесь же. `arm` — намерение «Buy + Arm». */
export function TokenFrame({ mint, onArm, onOpenToken, onTrade, onReady }: { mint: string; onReady: () => void; onArm: () => void; onOpenToken: (mint: string) => void; onTrade: (arm: boolean) => void }) {
  const [full, setFull] = useState(false)
  const armed = useGuards(true).data?.guards.some((g) => g.mint === mint && canCancel(g)) ?? false
  return <XrayTokenCard armed={armed} compact={!full} mint={mint} onArm={onArm} onClose={() => ScryNative.finishOverlay()} onFull={() => setFull(true)} onOpenToken={onOpenToken} onReady={onReady} onTrade={onTrade} />
}
