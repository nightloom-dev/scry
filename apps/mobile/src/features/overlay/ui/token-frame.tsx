import { useGuards } from '@/features/guard/data-access/use-guards'
import { canCancel } from '@/features/guard/util/guard'
import { XrayTokenCard } from '@/features/xray/ui/xray-card'

/** Направление guard→xray (INV-12): «уже под защитой» считает шторка, карточка X-Ray про guard не знает. Грузится lazy (scry-0ow.20). */
export function TokenFrame({ mint, onArm, onOpenToken, onTrade, onReady }: { mint: string; onReady: () => void; onArm: () => void; onOpenToken: (mint: string) => void; onTrade: (guardSupported: boolean) => void }) {
  const armed = useGuards(true).data?.guards.some((g) => g.mint === mint && canCancel(g)) ?? false
  return <XrayTokenCard armed={armed} mint={mint} onReady={onReady} onArm={onArm} onOpenToken={onOpenToken} onTrade={onTrade} />
}
