import { useQueries, useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'

import { useNet } from '@/features/cluster/data-access/use-net'
import { xrayTokenQuery } from '@/features/xray/data-access/use-xray-token'
import { apiEnv } from '@/lib/api/client'
import { rpcTokenAccountsMock } from '@/lib/api/fixtures'
import { proxyTransport, rpcProxyUrl } from '@/lib/api/rpc'
import { secureTokenStore } from '@/lib/api/secure-store'
import { parseTokenAccounts, splitPositions, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../util/positions'

const call = (programId: string, owner: string) => ({
  jsonrpc: '2.0', id: 1, method: 'getTokenAccountsByOwner', params: [owner, { programId }, { encoding: 'jsonParsed' }],
})

/** Позиции кошелька §4.5 (A-55): getTokenAccountsByOwner через RPC-прокси сервера для SPL Token и Token-2022 + вердикты X-Ray по каждому минту. */
export function usePositions() {
  const owner = useMobileWallet().account?.address
  const net = useNet()
  const url = rpcProxyUrl(net)
  const accounts = useQuery({
    queryKey: ['positions', net, owner],
    enabled: !!owner && (apiEnv.mock || !!url),
    queryFn: async () => {
      if (apiEnv.mock) return parseTokenAccounts([rpcTokenAccountsMock.spl, rpcTokenAccountsMock.token2022])
      const send = proxyTransport(url!, secureTokenStore)
      return parseTokenAccounts(await Promise.all([TOKEN_PROGRAM, TOKEN_2022_PROGRAM].map((p) => send({ payload: call(p, owner!) }))))
    },
  })
  const positions = accounts.data ?? []
  const xray = useQueries({ queries: positions.map((p) => xrayTokenQuery(p.mint, owner)) })
  const verdicts = Object.fromEntries(positions.map((p, i) => [p.mint, xray[i]?.data?.verdict]))
  const tokens = Object.fromEntries(positions.map((p, i) => [p.mint, xray[i]?.data?.token]))
  return { ...splitPositions(positions, verdicts), tokens, isPending: accounts.isPending && accounts.fetchStatus !== 'idle', isError: accounts.isError }
}
