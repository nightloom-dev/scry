import { useEffect, useRef } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { shouldReauth } from '@/features/wallet/util/should-reauth'

/** Единственное место эффекта смены сети: монтировать ровно один раз в корне MainActivity (сеть меняется только в настройках). */
export function useNetReauth() {
  const { account, connect } = useWalletSession()
  const net = useNet()
  const prevNet = useRef(net)
  useEffect(() => {
    if (shouldReauth(prevNet.current, net, !!account)) void connect()
    prevNet.current = net
  }, [net, account, connect])
}
