// Endpoint templates used as `sources[].endpoint` (SPEC 5.3). Requests are built from the same paths with real addresses.
export const EP = {
  info: 'onchain/networks/solana/tokens/{a}/info',
  market: 'onchain/networks/solana/tokens/{a}?include=top_pools',
  multi: 'onchain/networks/solana/tokens/multi/{a,b}',
  price: 'onchain/simple/networks/solana/token_price/{a}',
  pool: 'onchain/networks/solana/pools/{pool}',
  liq: 'onchain/networks/solana/pools/{pool}/liquidity_events',
  trades: 'onchain/networks/solana/tokens/{a}/trades',
  range: 'onchain/networks/solana/pools/{pool}/trades/range',
  holders: 'onchain/networks/solana/tokens/{a}/top_holders',
  traders: 'onchain/networks/solana/tokens/{a}/top_traders',
  chart: 'onchain/networks/solana/tokens/{a}/holders_chart',
  search: 'onchain/search/pools',
  walletPnl: 'onchain/wallets/{w}/pnl',
  walletBalances: 'onchain/wallets/{w}/balances',
  walletTrades: 'onchain/networks/solana/wallets/{w}/trades',
  walletTransfers: 'onchain/networks/solana/wallets/{w}/transfers',
  rwaList: 'rwas/list',
  rwa: 'rwas/{id}',
  rwaChart: 'rwas/{id}/market_chart',
  rpcMint: 'rpc:getAccountInfo',
} as const;
export const NET = '/onchain/networks/solana';
