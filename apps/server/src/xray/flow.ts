// ADR-0024 fields built from CoinGecko answers: the last hour of a pool's price and the live flow of a token. A figure that is not
// in the answer is a missing field, never a guess.
import type { TradeRow, XrayTokenResponse } from '@scry/shared';
import { parseOhlcv } from '../detector/cgshapes.js';
import { parseLiveTrades } from '../live/trades.js';
import { addrOf, num, rowsAt, str } from './parse.js';
import { FLOW } from './rules.config.js';

type LiveFlow = NonNullable<XrayTokenResponse['liveFlow']>;
const WSOL = 'So11111111111111111111111111111111111111112';

/** Close prices of the minute candles of the last hour, oldest first, at most FLOW.price1hMax; undefined when the answer has none. */
export function price1hOf(doc: unknown, nowMs: number): Array<[number, number]> | undefined {
  const seen = new Set<number>();
  const pts = parseOhlcv(doc).filter((c) => c.at >= nowMs - FLOW.priceWindowMs && c.at <= nowMs && !seen.has(c.at) && seen.add(c.at))
    .slice(-FLOW.price1hMax).map((c): [number, number] => [c.at, c.close]);
  return pts.length ? pts : undefined;
}

/**
 * Live flow of `mint` from a trades answer (token or pool trades). The side is the side the token is on (received = buy, given = sell),
 * not the `kind` field, which is relative to the pool. `amountSol` only when the other side is wSOL. A row missing its side, time,
 * trader or hash is not a trade we can show and is skipped.
 * buyShare = buy USD / total USD over the rows with a USD value. Returns null for an answer with no rows, undefined when rows exist
 * but none can be used (or none has a USD value): the field is left out.
 */
export function liveFlowOf(doc: unknown, mint: string, symbol: string | null): LiveFlow | null | undefined {
  const rows = rowsAt(doc, 'data');
  if (!rows) return undefined;
  if (!rows.length) return null;
  const trades: TradeRow[] = [];
  let buyUsd = 0, totalUsd = 0;
  for (const r of rows) {
    const from = str(r.from_token_address), to = str(r.to_token_address);
    const side = to === mint ? 'buy' : from === mint ? 'sell' : null;
    // the shared pool-trades parser decides which rows are trades (hash, time, taker); the token side and amounts come from the row
    const lt = parseLiveTrades({ data: [{ id: r.id, attributes: r }] })[0];
    const trader = lt && addrOf(lt.wallet);
    if (!side || !lt || !trader) continue;
    const hash = lt.tx;
    const usd = num(r.volume_in_usd);
    if (usd !== null && usd >= 0) { totalUsd += usd; if (side === 'buy') buyUsd += usd; }
    const other = side === 'buy' ? { token: from, amount: num(r.from_token_amount) } : { token: to, amount: num(r.to_token_amount) };
    trades.push({ side, mint, symbol, amountSol: other.token === WSOL ? other.amount : null, valueUsd: usd, trader, txHash: hash, at: lt.at });
  }
  if (!trades.length || totalUsd <= 0) return undefined;
  trades.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)); // stable: rows of one second keep the answer's order
  return { buyShare: buyUsd / totalUsd, trades: trades.slice(0, FLOW.tradesMax) };
}
