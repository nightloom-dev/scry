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

/** §4.9 «Щиты»: список Guard кошелька в выбранной сети. */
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
 * §4.7: prepare -> пользователь видит список транзакций -> подтверждение -> подпись ИМЕННО показанного bundle -> txConfirm.
 * Перед подписью ставится замок на затронутые Guard (`sign-lock`, A-60): после неясного итога и ухода с экрана они заблокированы, пока список не покажет смену статуса или не истечёт LOCK_TTL_MS.
 */
export function useGuardActions(list: Guard[] = [], mints: string[] = []) {
  const net = useNet()
  const wallet = useWallet().account?.address
  const qc = useQueryClient()
  const sign = useSignBundle()
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  // Mints of the last signed bundle: the outcome text covers exactly these rows.
  const [outcomeMints, setOutcomeMints] = useState<string[]>([])
  const { locks, begin } = useSignLocks([...list.map((g) => guardLockId(g.id)), ...mints], sign) // переживает уход с экрана (A-60)
  const preparing = useRef(false)
  const prep = useMutation({
    onSettled: () => { preparing.current = false },
    mutationFn: async (f: () => Promise<Prep>) => setPrepared({ snapshot: {}, ...(await f()) }),
  })
  const start = (f: () => Promise<Prep>) => {
    if (preparing.current || prepared || sign.isPending) return
    preparing.current = true
    if (canResetOutcome(sign.data)) sign.reset() // после «статус неизвестен» итог не стираем (A-60)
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
    /** Продажа одной позиции: тот же exit/prepare, предпросмотр и замок (по mint, общий с Trade). */
    sell: (mint: string) => start(async () => ({ kind: 'exit', mint, ...(await api('exitPrepare', { body: { target: { kind: 'position' as const, mint }, pct: 100, cluster: net, wallet: need() } })) })),
    dismiss: () => { if (!sign.isPending) { setPrepared(null); if (canResetOutcome(sign.data)) sign.reset() } },
    confirm: () => {
      if (!prepared) return
      const { bundle, snapshot: snap, mint } = prepared
      setOutcomeMints(mint ? [mint] : list.filter((g) => g.id in snap).map((g) => g.mint))
      begin([...Object.keys(snap).map(guardLockId), ...(mint ? [mint] : [])], Object.fromEntries(Object.entries(snap).map(([id, status]) => [guardLockId(id), status])))
      sign.mutate(bundle, {
        onSuccess: () => setPrepared(null),
        onSigned: refresh, // из mutationFn — переживает закрытие экрана
        onRetried: refresh, // повтор txConfirm дал новый статус — список и позиции перезапрашиваем и после него
      })
    },
    /** Id Guard с уже отправленной подписью и неизменившимся статусом в списке. */
    locked: lockedIds(locks, list, Date.now()),
    outcomeMints,
    /** mint с отправленной продажей и неясным итогом. */
    lockedMints: new Set(mints.filter((m) => locks[m])),
    /** Замок mint для PendingExplorerLink. */
    mintLock: (m: string) => (locks[m] ? { ...locks[m]!, cluster: net } : undefined),
  }
}
