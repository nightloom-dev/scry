import { useEffect, useRef } from 'react'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { shouldReauth } from '@/features/wallet/util/should-reauth'

/** Единственное место эффекта смены сети: монтировать ровно один раз в корне MainActivity (сеть меняется только в настройках). */
export function useNetReauth() {
  const { account, connect } = useWalletSession()
  const { cluster } = useAppCluster()
  const net = cluster.id === 'solana:mainnet' ? 'mainnet' : 'devnet'
  const prevNet = useRef(net)
  useEffect(() => {
    if (shouldReauth(prevNet.current, net, !!account)) void connect()
    prevNet.current = net
  }, [net, account, connect])
}
