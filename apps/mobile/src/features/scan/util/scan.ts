import type { Target } from '@/features/overlay/util/overlay-flow'

/** Target -> X-Ray route params (the same screens that Shields and Discover open). */
export function targetRoute(x: Target) {
  switch (x.kind) {
    case 'token': return { pathname: '/xray/token/[mint]', params: { mint: x.mint } } as const
    case 'wallet': return { pathname: '/xray/wallet/[address]', params: { address: x.address, ...(x.token ? { token: x.token } : {}), ...(x.postTimes?.[0] ? { postTs: x.postTimes[0] } : {}) } } as const
    case 'ticker': return { pathname: '/xray/ticker/[symbol]', params: { symbol: x.symbol } } as const
    case 'rwa': return { pathname: '/xray/rwa/[id]', params: { id: x.query } } as const
  }
}
