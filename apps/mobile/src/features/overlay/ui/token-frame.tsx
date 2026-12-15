import { useState } from 'react'

import { useGuards } from '@/features/guard/data-access/use-guards'
import { canCancel } from '@/features/guard/util/guard'
import { XrayTokenCard } from '@/features/xray/ui/xray-card'

/** Direction guard→xray (INV-12): the sheet computes "already protected", the X-Ray card knows nothing about guard. Loaded lazily. Compact card; "Full X-Ray" expands the full one in place. `arm` is the "Buy + Arm" intent. */
export function TokenFrame({ mint, onClose, onArm, onOpenToken, onTrade, onReady }: { mint: string; onClose: () => void; onReady: () => void; onArm: () => void; onOpenToken: (mint: string) => void; onTrade: (arm: boolean) => void }) {
  const [full, setFull] = useState(false)
  const armed = useGuards(true).data?.guards.some((g) => g.mint === mint && canCancel(g)) ?? false
  return <XrayTokenCard armed={armed} compact={!full} mint={mint} onArm={onArm} onClose={onClose} onFull={() => setFull(true)} onOpenToken={onOpenToken} onReady={onReady} onTrade={onTrade} />
}
