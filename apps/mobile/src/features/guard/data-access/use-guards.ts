import type { ArmRequest, Guard, TxBundle } from '@scry/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { useRef, useState } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import { useSignLocks } from '@/features/wallet/data-access/use-sign-lock'
import { useSignBundle } from '@/features/wallet/data-access/use-sign-bundle'
import { canResetOutcome } from '@/features/wallet/util/sign-bundle'
import { api } from '@/lib/api/secure-store'
import { refreshGuards } from '@/lib/refresh-guards'
import { armBody, exitAllBody, guardLockId, lockedIds } from '../util/guard'

/** Shields: the wallet's Guard list on the selected network. */
export function useGuards(enabled = true) {
  const net = useNet()
  const wallet = useWallet().account?.address
  return useQuery({
    enabled: enabled && !!wallet,
    queryKey: ['guards', net, wallet],
    queryFn: () => api('guards', { query: { cluster: net } }),
    refetchInterval: 30_000,
  })
}

type Snapshot = Record<string, Guard['status']>
export type Prepared = { bundle: TxBundle; expectedOutUsd?: number | null; floorPct?: number; kind: 'arm' | 'cancel' | 'update' | 'exit'; snapshot: Snapshot; mint?: string }
type Prep = Omit<Prepared, 'snapshot'> & { snapshot?: Snapshot }

/**
 * prepare -> the user sees the tx list -> confirmation -> sign EXACTLY the bundle that was shown -> txConfirm.
 * Before signing, a lock is set on the affected Guards (`sign-lock`): after an unclear outcome and leaving the screen they stay locked until the list shows a status change or LOCK_TTL_MS expires.
 */
export function useGuardActions(list: Guard[] = [], mints: string[] = []) {
  const net = useNet()
  const wallet = useWallet().account?.address
  const qc = useQueryClient()
  const sign = useSignBundle()
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  // Mints of the last signed bundle: the outcome text covers exactly these rows.
  const [outcomeMints, setOutcomeMints] = useState<string[]>([])
  const { locks, begin } = useSignLocks([...list.map((g) => guardLockId(g.id)), ...mints], sign) // survives leaving the screen
  const preparing = useRef(false)
  const prep = useMutation({
    onSettled: () => { preparing.current = false },
    mutationFn: async (f: () => Promise<Prep>) => setPrepared({ snapshot: {}, ...(await f()) }),
  })
  const start = (f: () => Promise<Prep>) => {
    if (preparing.current || prepared || sign.isPending) return
    preparing.current = true
    if (canResetOutcome(sign.data)) sign.reset() // after "status unknown" the outcome is not cleared
    prep.mutate(f)
  }
  const need = () => {
    if (!wallet) throw new Error('wallet not connected')
    return wallet
  }
  const refresh = () => refreshGuards(qc)
  const one = (g: Guard): Snapshot => ({ [g.id]: g.status })
  return {
    sign, prepared, prep,
    arm: (mint: string, params: ArmRequest) => start(async () => ({ kind: 'arm', ...(await api('guardPrepare', { body: armBody(mint, net, need(), params) })) })),
    cancel: (g: Guard) => start(async () => ({ kind: 'cancel', snapshot: one(g), ...(await api('guardCancelPrepare', { params: { id: g.id }, body: {} })) })),
    resign: (g: Guard) => start(async () => ({ kind: 'update', snapshot: one(g), ...(await api('guardUpdatePrepare', { params: { id: g.id }, body: { params: g.params } })) })),
    exitAll: () => start(async () => ({
      kind: 'exit',
      snapshot: Object.fromEntries(list.filter((g) => g.status === 'ARMED' || g.status === 'NEEDS_RESIGN').map((g) => [g.id, g.status])),
      ...(await api('exitPrepare', { body: exitAllBody(net, need()) })),
    })),
    /** Sells one position: the same exit/prepare, preview and lock (keyed by mint, shared with Trade). */
    sell: (mint: string) => start(async () => ({ kind: 'exit', mint, ...(await api('exitPrepare', { body: { target: { kind: 'position' as const, mint }, pct: 100, cluster: net, wallet: need() } })) })),
    dismiss: () => { if (!sign.isPending) { setPrepared(null); if (canResetOutcome(sign.data)) sign.reset() } },
    confirm: () => {
      if (!prepared) return
      const { bundle, snapshot: snap, mint } = prepared
      setOutcomeMints(mint ? [mint] : list.filter((g) => g.id in snap).map((g) => g.mint))
      begin([...Object.keys(snap).map(guardLockId), ...(mint ? [mint] : [])], Object.fromEntries(Object.entries(snap).map(([id, status]) => [guardLockId(id), status])))
      sign.mutate(bundle, {
        onSuccess: () => setPrepared(null),
        onSigned: refresh, // called from mutationFn, so it survives the screen closing
        onRetried: refresh, // a txConfirm retry produced a new status: refetch the list and positions after it too
      })
    },
    /** Ids of Guards whose signature was already sent and whose status in the list is unchanged. */
    locked: lockedIds(locks, list, Date.now()),
    outcomeMints,
    /** Mints with a sent sale and an unclear outcome. */
    lockedMints: new Set(mints.filter((m) => locks[m])),
    /** Mint lock for PendingExplorerLink. */
    mintLock: (m: string) => (locks[m] ? { ...locks[m]!, cluster: net } : undefined),
  }
}
