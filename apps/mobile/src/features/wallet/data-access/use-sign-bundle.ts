import type { TxBundle } from '@scry/shared'
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit'
import { useMutation } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'
import { useRef, useState } from 'react'

import { api } from '@/lib/api/secure-store'
import { isTooManyPayloads, withSent } from '../util/wallet-error'
import { notifySafe, planBatches, retryAndNotify, sendBatches, settleSign, watchSession } from '../util/sign-bundle'

/**
 * The bundle shown to the user -> one signAndSendTransactions -> txConfirm per signature (Trade and Escape Hatch).
 * A wallet error with no signatures is thrown (the UI filters out cancellation); with a prefix of signatures it is `partial`.
 * A parallel `mutate` is ignored (a double tap cannot produce two signatures): one guard for all features.
 */
export function useSignBundle() {
  const { signAndSendTransactions, path, maxTransactionsPerRequest } = useWallet()
  const sending = useRef(false)
  // Session was reset (refresh rejected): retrying txConfirm is useless until a new sign-in; the UI shows Sign in.
  const [sessionLost, setSessionLost] = useState(false)
  const confirmFn = (cluster: TxBundle['cluster']) => (p: Parameters<Parameters<typeof settleSign>[4]>[0]) =>
    api('txConfirm', { body: { ...p, cluster } })
  const m = useMutation({
    onSettled: () => { sending.current = false },
    mutationFn: async (bundle: TxBundle) => {
      const enc = getBase64Encoder()
      const b58 = getBase58Decoder()
      const dec = getTransactionDecoder()
      let txs
      try {
        txs = bundle.transactions.map((u) => dec.decode(enc.encode(u.tx)))
      } catch (e) {
        throw withSent(e, false) // before the wallet: not "sent"; raw text goes to the log only (signErrorView does not show it)
      }
      const toB58 = (bytes: Uint8Array) => b58.decode(bytes)
      const send = (batches: (typeof txs)[]) =>
        sendBatches(batches, async (b) => (await signAndSendTransactions(b, 0n)).map(toB58))
      // Batch: first try everything in one call; a wallet with a limit of 1 answers TOO_MANY_PAYLOADS (-5) before signing; in that case send them one at a time.
      // Limitation: getCapabilities in a separate wallet session means an extra screen; add it if wallet-ui exposes it.
      // Seeker: there are no -5 codes, so split up front using the authorization capabilities.
      let r = await send(path === 'seeker' ? planBatches(txs, maxTransactionsPerRequest ?? txs.length) : [txs])
      if (path !== 'seeker' && !r.sigs.length && isTooManyPayloads(r.error)) r = await send(planBatches(txs, 1))
      const { sigs, error } = r
      const res = await settleSign(path, bundle, sigs, error, watchSession(confirmFn(bundle.cluster), () => setSessionLost(true)))
      notifySafe(onSigned.current, res) // like onRetried: from mutationFn, not from the mutate callback, which is lost when the screen closes
      return res
    },
  })
  // Confirmation retry: manual; runs only txConfirm for the known signatures (no resend); the result replaces the sign result.
  const retry = useMutation({
    mutationFn: async (): Promise<NonNullable<typeof m.data>> => {
      setSessionLost(false)
      const { cluster } = m.variables!
      return retryAndNotify(m.variables!, (retry.data ?? m.data)!, watchSession(confirmFn(cluster), () => setSessionLost(true)), onRetried.current)
    },
    onSettled: () => { retrying.current = false },
  })
  const retrying = useRef(false)
  // `onSigned` receives the first sign result, `onRetried` the result of a successful manual retry; both are called inside mutationFn.
  type Res = NonNullable<typeof m.data>
  const onRetried = useRef<(res: Res) => void>(undefined)
  const onSigned = useRef<(res: Res) => void>(undefined)
  const mutate = (bundle: TxBundle, options?: Parameters<typeof m.mutate>[1] & { onRetried?: (res: Res) => void; onSigned?: (res: Res) => void }) => {
    if (sending.current) return
    sending.current = true
    retry.reset()
    setSessionLost(false)
    const { onRetried: cb, onSigned: first, ...opts } = options ?? {}
    onRetried.current = cb
    onSigned.current = first
    m.mutate(bundle, opts)
  }
  const retryConfirmNow = () => {
    if (retrying.current || !m.data) return
    retrying.current = true
    retry.mutate()
  }
  const reset = () => { retry.reset(); m.reset() }
  return { ...m, data: retry.data ?? m.data, mutate, reset, retryConfirm: retryConfirmNow, retrying: retry.isPending, sessionLost }
}
