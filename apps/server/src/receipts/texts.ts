// English text of every fact and headline key the server emits, for the public receipt page (presentation only:
// the signed payload keeps the raw keys). {name} placeholders are filled from the key's params; templates contain
// no HTML-special characters, and every filled value is escaped by the caller.
export const FACTS: Record<string, string> = {
  'fact.bundled_launch': 'Bundled launch: {pct}% of supply bought in the first slots, wallets: {wallets}',
  'fact.clone': 'Clone: {count} tokens named {symbol}',
  'fact.clone_ambiguous': 'Possible copy: {count} tokens named {symbol}, the original is unclear',
  'fact.creator_holds': 'Creator still holds {pct}% of supply',
  'fact.creator_sold': 'Creator sold {pct}% of their tokens ({usd}) {ago} ago',
  'fact.crowd_danger': '{danger} of {total} Seeker owners ({pct}%) voted this token dangerous',
  'fact.data_incomplete': 'Data is incomplete (section: {section})',
  'fact.free_transfers': 'Free incoming transfers in the last {days} days: {count}',
  'fact.freeze_authority_active': 'Freeze authority is active: accounts can be frozen',
  'fact.gt_score_low': 'GeckoTerminal score is low: {score}',
  'fact.honeypot': 'Flagged as a honeypot: selling may be blocked',
  'fact.insight': 'Insight: {title}',
  'fact.launchpad': 'Bonding curve not completed yet',
  'fact.liquidity_unlocked': 'Liquidity is not locked: only {pct}% is locked',
  'fact.listed_verified': 'Listed and verified on CoinGecko',
  'fact.low_liquidity': 'Low liquidity: {usd} in the pool',
  'fact.lp_removed': '{usd} liquidity ({pct}%) removed {ago} ago',
  'fact.mint_authority_active': 'Mint authority is active: the issuer can mint more tokens',
  'fact.no_liquidity_pool': 'No liquidity pool found: this token may be impossible to sell',
  'fact.news': 'News: {title}',
  'fact.pool_young': 'Pool is only {age} old',
  'fact.pump_holders_falling': 'Holders are leaving after the pump: {from} to {to}, price +{pct}% in 24h',
  'fact.rwa_issuer_rights': 'Tokenized asset: the issuer can freeze or reclaim tokens',
  'fact.sell_pressure': 'Sell pressure: {sellers} sellers vs {buyers} buyers',
  'fact.selling_now': 'The wallet is selling right now',
  'fact.serial_launcher': 'Creator launched {count} tokens before',
  'fact.sold_more_than_bought': 'Sold more than bought: the rest came in for free',
  'fact.token_extension_risk': 'Risky token extensions: {list}',
  'fact.top10_concentrated': 'Top 10 holders own {pct}% of supply',
  'fact.top_traders_exited': '{k} of {n} top traders have exited',
  'fact.unpriced_assets': 'Assets without a price (not counted): {count}',
};

// A headline is the top fact of the verdict, so each fact has the same text as a headline unless listed below.
export const HEADLINES: Record<string, string> = {
  ...Object.fromEntries(Object.entries(FACTS).map(([k, t]) => [`headline.${k.slice('fact.'.length)}`, t])),
  'headline.clone': 'Clone: 1 of {count} tokens named {symbol}',
  'headline.healthy': 'No danger signals',
  'headline.freeze_authority_active': 'Freeze authority active: tokens can be frozen',
  'headline.honeypot': 'Honeypot: selling may be blocked',
  'headline.insiders_exiting': 'Insiders exiting: creator removed {usd} of liquidity {ago} ago, {k} of {n} top traders already sold',
  'headline.lp_removed': 'Liquidity pulled: {pct}% removed',
  'headline.mint_authority_active': 'Mint authority active: supply can be inflated',
  'headline.rwa_clean': 'Trades close to the underlying, liquidity is fine',
  'headline.rwa_premium': 'Premium to the market price: {pct}%',
  'headline.rwa_no_pool': 'No trading pool on Solana found',
  'headline.rwa_thin_liquidity': 'Thin liquidity: {usd} in the pool',
  'headline.wallet_trader_clean': 'No penalties found. Traded in the last 30 days',
  'headline.wallet_rug_links': 'Transfers with creators of tokens flagged as rug: {n}',
  'headline.wallet_shiller_dumps': 'Bought before the post and sold after it: {pct}% sold',
  'headline.wallet_funded_by_deployer': 'First visible activity: SOL from a token creator',
  'headline.wallet_free_tokens': 'Received this token for free',
  'headline.wallet_shiller_clean': 'Has recorded calls, no penalties',
  'headline.wallet_unknown': 'Not enough data about this wallet',
};

export const SEVERITY: Record<string, string> = { critical: 'Critical', warn: 'Warning', info: 'Info', positive: 'Positive' };

const dur = (s: number) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} d`);
/** Money and durations read better formatted; strings (already formatted or attacker-controlled) pass through. */
const fmt = (name: string, v: string | number): string =>
  name === 'list' ? String(v).split(',').map((x) => x.replace(/_/g, ' ').trim()).join(', ')
  : typeof v !== 'number' || !Number.isFinite(v) ? String(v)
  : name === 'usd' ? `$${Math.round(v).toLocaleString('en-US')}`
  : name === 'ago' || name === 'age' ? dur(Math.max(0, Math.round(v)))
  : String(v);

/** Fills {name} placeholders; `show` escapes each value. A missing param shows "?". Returns null for an unknown key. */
export const fill = (map: Record<string, string>, key: string, p: Record<string, string | number>, show: (v: string) => string): string | null => {
  const t = Object.hasOwn(map, key) ? map[key]! : null;
  return t === null ? null : t.replace(/\{(\w+)\}/g, (_, n: string) => (Object.hasOwn(p, n) ? show(fmt(n, p[n]!)) : '?'));
};
