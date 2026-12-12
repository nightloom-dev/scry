import type { ArmParams, Guard, TxBundle } from '@scry/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { useRef, useState } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import { useSignBundle } from '@/features/wallet/data-access/use-sign-bundle'
import { canResetOutcome } from '@/features/wallet/util/sign-bundle'
import { api } from '@/lib/api/secure-store'
import { armBody, exitAllBody, lockedIds } from '../util/guard'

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
type Sent = Record<string, { status: Guard['status']; at: number }>
export type Prepared = { bundle: TxBundle; expectedOutUsd?: number | null; kind: 'arm' | 'cancel' | 'update' | 'exit'; snapshot: Snapshot }
type Prep = Omit<Prepared, 'snapshot'> & { snapshot?: Snapshot }

/**
 * §4.7: prepare -> пользователь видит список транзакций -> подтверждение -> подпись ИМЕННО показанного bundle -> txConfirm.
 * После подписи (в т.ч. «статус неизвестен») действия по затронутым Guard заблокированы, пока список не покажет смену статуса.
 */
export function useGuardActions(list: Guard[] = []) {
  const net = useNet()
  const wallet = useWallet().account?.address
  const qc = useQueryClient()
  const sign = useSignBundle()
  const [prepared, setPrepared] = useState<Prepared | null>(null)
  const [snapshot, setSnapshot] = useState<Sent>({})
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
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['guards'] }); void qc.invalidateQueries({ queryKey: ['positions'] }) }
  const one = (g: Guard): Snapshot => ({ [g.id]: g.status })
  return {
    sign, prepared, prep,
    arm: (mint: string, params: ArmParams) => start(async () => ({ kind: 'arm', ...(await api('guardPrepare', { body: armBody(mint, net, need(), params) })) })),
    cancel: (g: Guard) => start(async () => ({ kind: 'cancel', snapshot: one(g), ...(await api('guardCancelPrepare', { params: { id: g.id }, body: {} })) })),
    resign: (g: Guard) => start(async () => ({ kind: 'update', snapshot: one(g), ...(await api('guardUpdatePrepare', { params: { id: g.id }, body: { params: g.params } })) })),
    exitAll: () => start(async () => ({
      kind: 'exit',
      snapshot: Object.fromEntries(list.filter((g) => g.status === 'ARMED' || g.status === 'NEEDS_RESIGN').map((g) => [g.id, g.status])),
      ...(await api('exitPrepare', { body: exitAllBody(net, need()) })),
    })),
    dismiss: () => { if (!sign.isPending) { setPrepared(null); if (canResetOutcome(sign.data)) sign.reset() } },
    confirm: () => {
      if (!prepared) return
      const { bundle, snapshot: snap } = prepared
      sign.mutate(bundle, {
        onSuccess: () => { setSnapshot((s) => ({ ...s, ...Object.fromEntries(Object.entries(snap).map(([id, status]) => [id, { status, at: Date.now() }])) })); setPrepared(null) },
        onSettled: refresh,
        onRetried: refresh, // повтор txConfirm дал новый статус — список и позиции перезапрашиваем и после него
      })
    },
    /** Id Guard с уже отправленной подписью и неизменившимся статусом в списке. */
    locked: lockedIds(snapshot, list, Date.now()),
  }
}
