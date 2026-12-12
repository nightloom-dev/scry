// Normalised CoinGecko / RPC data the deep rules work on. The parsers in `deep.parse.ts` produce them; a null leaf means "not reported".
import type { Slot } from './sink.js';

export type Holder = { address: string; label: string | null; pct: number | null };
export type Trader = { address: string; buy: number | null; sell: number | null };
export type Point = { t: number; n: number };
export type PoolData = { reserveUsd: number | null; createdAtMs: number | null; lockedPct: number | null; buyers5: number | null; sellers5: number | null; net5Usd: number | null };
export type LiqEvent = { remove: boolean | null; from: string | null; usd: number | null; at: number | null };
export type Trade = { from: string | null; kind: 'buy' | 'sell' | null; usd: number | null; out: number | null; at: number | null; slot: number | null; hash: string | null };
export type DevToken = { buys: number | null; sells: number | null };
export type Ext22 = { program: 'spl-token' | 'token-2022'; flags: string[]; /** From the base mint layout: is each authority set. */ authorities: { mint: boolean; freeze: boolean } };
export type Price = { priceUsd: number | null; change24hPct: number | null };

export type Deep = {
  nowMs: number;
  price: Slot<Price>;
  holders: Slot<Holder[]>;
  traders: Slot<Trader[]>;
  chart: Slot<Point[]>;
  pool: Slot<PoolData>;
  liq: Slot<LiqEvent[]>;
  trades: Slot<Trade[]>;
  devPnl: Slot<DevToken[]>;
  range: Slot<Trade[]>;
  mint22: Slot<Ext22>;
  clones: Slot<import('./clones.js').CloneSet>;
};
