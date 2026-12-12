// Fixtures follow the documented CoinGecko response shapes (docs read 2026-12-11).
// They are replaced by live recordings in spike S4 (scry-2ez.16).
export const MINT = 'So11111111111111111111111111111111111111112';

export const tokenInfo = {
  data: {
    id: `solana_${MINT}`,
    type: 'token',
    attributes: {
      address: MINT,
      name: 'Test Token',
      symbol: 'TEST',
      mint_authority: null,
      freeze_authority: null,
      is_honeypot: false,
      gt_score: 87.5,
      gt_verified: true,
      holders: { count: 1200, distribution_percentage: { top_10: '31.2', '11_20': '9.1', '21_40': '10.4', rest: '49.3' } },
    },
  },
};

export const tokenPrice = {
  data: { id: 'x', type: 'simple_token_price', attributes: { token_prices: { [MINT]: '151.2' } } },
};
