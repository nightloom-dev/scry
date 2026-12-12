import { address } from '@solana/kit'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useWallet } from '@/features/wallet/data-access/use-wallet'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { useNet } from '@/features/cluster/data-access/use-net'
import { xrayTokenQuery } from '@/features/xray/data-access/use-xray-token'
import { apiEnv } from '@/lib/api/client'
import { rpcTokenAccountsMock } from '@/lib/api/fixtures'
import { MAX_VERDICTS, parseTokenAccounts, splitPositions, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../util/positions'

const MIN = 60_000

/** Позиции кошелька §4.5 (A-55): getTokenAccountsByOwner через kit-RPC (прокси сервера) для SPL Token и Token-2022 + вердикты X-Ray. Ошибки RPC — isError. */
export function usePositions() {
  const owner = useWallet().account?.address
  const net = useNet()
  const { client } = useAppCluster()
  const accounts = useQuery({
    queryKey: ['positions', net, owner],
    enabled: !!owner,
    staleTime: MIN,
    queryFn: async () => {
      if (apiEnv.mock) return parseTokenAccounts([rpcTokenAccountsMock.spl, rpcTokenAccountsMock.token2022])
      const rpc = client.rpc
      return parseTokenAccounts(
        await Promise.all([TOKEN_PROGRAM, TOKEN_2022_PROGRAM].map((p) => rpc.getTokenAccountsByOwner(address(owner!), { programId: address(p) }, { encoding: 'jsonParsed' }).send())),
      )
    },
  })
  const positions = accounts.data ?? []
  // Запросы вердиктов — только первым MAX_VERDICTS позициям; остальные без вердикта уходят в «неоценённые».
  const xray = useQueries({ queries: positions.slice(0, MAX_VERDICTS).map((p) => ({ ...xrayTokenQuery(p.mint, owner), staleTime: 5 * MIN, retry: 1 })) })
  const pending = positions.filter((_, i) => xray[i]?.isPending).map((p) => p.mint)
  const settled = positions.filter((p) => !pending.includes(p.mint))
  const verdicts = Object.fromEntries(positions.map((p, i) => [p.mint, xray[i]?.data?.verdict]))
  const tokens = Object.fromEntries(positions.map((p, i) => [p.mint, xray[i]?.data?.token]))
  return { ...splitPositions(settled, verdicts), pending: positions.filter((p) => pending.includes(p.mint)), tokens, isPending: accounts.isPending && accounts.fetchStatus !== 'idle', isError: accounts.isError }
}
