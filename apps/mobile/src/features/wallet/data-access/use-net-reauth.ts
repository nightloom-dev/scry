import { useEffect, useRef } from 'react'

import { useNet } from '@/features/cluster/data-access/use-net'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { shouldReauth } from '@/features/wallet/util/should-reauth'

/** The only place for the network-change effect: mount exactly once at the MainActivity root (the network changes only in settings). */
export function useNetReauth() {
  const { account, connect } = useWalletSession()
  const net = useNet()
  const prevNet = useRef(net)
  useEffect(() => {
    if (shouldReauth(prevNet.current, net, !!account)) void connect()
    prevNet.current = net
  }, [net, account, connect])
}
