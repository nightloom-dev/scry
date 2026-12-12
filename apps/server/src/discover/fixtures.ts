// Hand-written CoinGecko responses: shape per SPEC 5.3/5.10, not recorded (no API key yet). Replace with live recordings in spike S4.
export const M1 = '3ssjFWv3QX4ni9GE4rkUV41yZk1AFeryJjQ36BdZRB5F';
export const M2 = 'BPSNNGDxoCyzDn29YgroS3MV4dqku18a2gAkKciiWyNL';
export const M3 = 'Cb5WLA8BdUNvXxML7cFzWvWnSFFC9pc6x3xyTZxmyRHH';
export const POOL1 = 'So11111111111111111111111111111111111111112';

export const tokenRel = (mint: string) => ({ base_token: { data: { id: `solana_${mint}`, type: 'token' } } });
export const pool = (mint: string, o: { dex?: string; name?: string; price?: string; h24?: string; reserve?: string; address?: string } = {}) => ({
  id: `solana_${o.address ?? POOL1}`, type: 'pool',
  attributes: {
    address: o.address ?? POOL1, name: o.name ?? 'GIGA / SOL', base_token_price_usd: o.price ?? '0.00042',
    price_change_percentage: { h24: o.h24 ?? '12.5' }, reserve_in_usd: o.reserve ?? '60000', pool_created_at: '2026-12-12T08:00:00Z',
  },
  relationships: { ...tokenRel(mint), dex: { data: { id: o.dex ?? 'pumpswap', type: 'dex' } } },
});
export const tokenInc = (mint: string, symbol: string) => ({
  id: `solana_${mint}`, type: 'token', attributes: { address: mint, name: `${symbol} coin`, symbol, image_url: `https://img.example/${symbol}.png` },
});
export const poolsDoc = (pools: unknown[], tokens: unknown[]) => ({ data: pools, included: tokens });

export const multiDoc = (rows: Array<[string, string]>) => ({
  data: rows.map(([mint, symbol]) => ({ id: `solana_${mint}`, type: 'token', attributes: { address: mint, name: `${symbol} coin`, symbol, image_url: `https://img.example/${symbol}.png`, price_usd: '2.5' } })),
});
export const priceDoc = (changes: Record<string, string>) => ({
  data: { id: 'x', type: 'simple_token_price', attributes: { token_prices: {}, h24_price_change_percentage: changes } },
});
export const liqDoc = (events: Array<{ kind?: string; usd: string; ts: string }>) => ({
  data: events.map((e) => ({ type: 'liquidity_event', attributes: { kind: e.kind ?? 'remove', volume_in_usd: e.usd, block_timestamp: e.ts } })),
});
