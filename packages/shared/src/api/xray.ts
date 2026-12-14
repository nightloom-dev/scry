// X-Ray: token (quick/deep), ticker (clones), wallet (Shiller X-Ray + PTA), RWA, resolve.
import { z } from 'zod';
import { Address, Dex, I18n, IsoTime, Level, PricePoint, Source } from './common';
import { Fact, Verdict } from './verdict';

/** Entity on the wire: what the client extracted. Chat text is never sent. */
export const EntityInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('address'), value: Address, ocrVariants: z.array(Address).max(64).optional() }),
  z.object({ kind: z.literal('truncated'), prefix: z.string().min(3).max(8), suffix: z.string().min(3).max(8) }),
  z.object({ kind: z.literal('ticker'), symbol: z.string().min(1).max(15) }),
  z.object({ kind: z.literal('link'), url: z.url() }),
]);
export const ResolveRequest = z.object({
  entities: z.array(EntityInput).min(1).max(50),
  /** Tickers next to a truncated address: context for resolving it. */
  contextTickers: z.array(z.string()).max(10).optional(),
});
export const Candidate = z.object({
  address: Address,
  symbol: z.string().nullable(),
  name: z.string().nullable(),
  logoUrl: z.url().nullable(),
  reserveUsd: z.number().nullable(),
});
export const ResolveResult = z.object({
  index: z.number().int().min(0), // index into the input entities[]
  type: z.enum(['token', 'wallet', 'pool', 'tx', 'ticker', 'unknown']),
  confidence: z.enum(['high', 'medium', 'low']),
  candidates: z.array(Candidate),
  hint: I18n.optional(),
});
export const ResolveResponse = z.object({ results: z.array(ResolveResult) });

export const ResolveQuickRequest = z.object({ entities: z.array(EntityInput).min(1).max(20) });
export const ResolveQuickResponse = z.object({
  results: z.array(z.object({ index: z.number().int().min(0), mint: Address.nullable(), level: Level.nullable() })),
});

// v2 design fields (ADR-0024) are all optional: when one is missing, the UI hides that block.

/** Trade in a feed: wallet "Recent trades", token and RWA "Live flow". */
export const TradeRow = z.object({
  side: z.enum(['buy', 'sell']),
  mint: Address,
  symbol: z.string().nullable(),
  amountSol: z.number().nullable(),
  valueUsd: z.number().nullable(),
  trader: Address,
  txHash: z.string(),
  at: IsoTime,
});
/** "Live flow": buy share by volume over the server window and the pool's latest trades. */
export const LiveFlow = z.object({ buyShare: z.number().min(0).max(1), trades: z.array(TradeRow).max(20) });
/** SCRY assessment for an entity without a mint (wallet, RWA asset): level, score, phrase. Not a CoinGecko field. */
export const Assessment = z.object({
  level: Level,
  score: z.number().int().min(0).max(100),
  headline: I18n,
  computedBy: z.literal('SCRY'),
});

export const TokenSummary = z.object({
  mint: Address,
  name: z.string(),
  symbol: z.string(),
  logoUrl: z.url().nullable(),
  priceUsd: z.number().nullable(),
  change24hPct: z.number().nullable(),
  marketCapUsd: z.number().nullable(),
  coingeckoCoinId: z.string().nullable(),
  topPool: z.object({ address: Address, dex: Dex, reserveUsd: z.number().nullable(), createdAt: IsoTime.nullable() }).nullable(),
  /** The pool is supported by Escape Hatch (PumpSwap / DAMM v2). */
  guardSupported: z.boolean(),
  /** "Price · 1h": top-pool price over the last hour (OHLCV minute), ascending by time. */
  price1h: z.array(PricePoint).max(120).optional(),
});
export const RadarSummary = z.object({
  mint: Address,
  checks1h: z.number().int(),
  checks24h: z.number().int(),
  sgtCheckers24h: z.number().int(),
  votes: z.object({ danger: z.number().int(), clone: z.number().int(), safe: z.number().int() }),
  savingFlags: z.number().int(),
  /** Confirmed flags for SKR tips (ADR-0011); the author is not disclosed. */
  savingFlagIds: z.array(z.object({ id: z.string(), confirmedAt: IsoTime })).max(5).optional(),
});
/** Personal context, only when the request carries `wallet`. */
export const PersonalContext = z.object({
  holdingAmount: z.number(),
  avgEntryUsd: z.number().nullable(),
  pnlUsd: z.number().nullable(),
  portfolioValueUsd: z.number().nullable(),
});
export const XrayTokenQuery = z.object({ wallet: Address.optional() });
export const XrayTokenResponse = z.object({
  token: TokenSummary,
  verdict: Verdict,
  radar: RadarSummary.nullable(),
  personal: PersonalContext.nullable(),
  liveFlow: LiveFlow.nullable().optional(), // ADR-0024
});

export const CloneCandidate = Candidate.extend({
  priceUsd: z.number().nullable(),
  ageHours: z.number().nullable(),
  holders: z.number().int().nullable(),
  coingeckoCoinId: z.string().nullable(),
  score: z.number(),
  status: z.enum(['ORIGINAL', 'CLONE']),
  /** Candidate level (badge in the ticker list) and a description line. */
  level: Level.nullable().optional(),
  note: I18n.optional(),
});
export const XrayTickerResponse = z.object({
  symbol: z.string(),
  count: z.number().int(),
  canonical: CloneCandidate.nullable(),
  clones: z.array(CloneCandidate),
  ambiguous: z.boolean(),
  rwaId: z.string().nullable(),
  note: I18n,
  dataAsOf: IsoTime,
});

export const TokenPnl = z.object({ mint: Address, symbol: z.string().nullable(), realizedPnlUsd: z.number() });
/** viewer is the user's wallet for the "You" block. */
export const XrayWalletQuery = z.object({ token: Address.optional(), postTs: IsoTime.optional(), viewer: Address.optional() });
export const XrayWalletResponse = z.object({
  address: Address,
  realizedPnlUsd: z.number().nullable(),
  unrealizedPnlUsd: z.number().nullable(),
  profitableShare: z.number().min(0).max(1).nullable(),
  topWinners: z.array(TokenPnl),
  topLosers: z.array(TokenPnl),
  unpriced: z.array(z.object({ mint: Address, symbol: z.string().nullable(), amount: z.number() })),
  token: z
    .object({
      mint: Address,
      freeReceived: z.boolean(),
      freeTransfers: z.array(z.object({ from: Address, amount: z.number(), txHash: z.string(), at: IsoTime })),
      windowDays: z.number().int(),
    })
    .nullable(),
  alignment: z
    .object({
      postTs: IsoTime,
      firstBuyOffsetSec: z.number().nullable(), // < 0: bought before the post
      supplySharePct: z.number(),
      sellsAfterPost: z.number().int(),
      sellsAfterPostPct: z.number(),
      sellingNow: z.boolean(),
      headline: I18n,
    })
    .nullable(),
  facts: z.array(Fact),
  computedBy: z.literal('SCRY'),
  dataAsOf: IsoTime,
  sources: z.array(Source).min(1),
  verdict: Assessment.extend({ kind: z.enum(['TRADER', 'SHILLER', 'UNKNOWN']) }).nullable().optional(),
  /** 30-day PnL: realized total, cumulative series [ms, usd], trade count, share of profitable trades. */
  pnl30d: z
    .object({
      realizedUsd: z.number(),
      series: z.array(PricePoint).max(60),
      trades: z.number().int().min(0),
      winRate: z.number().min(0).max(1).nullable(),
    })
    .nullable()
    .optional(),
  /** "Funded by": the first incoming SOL transfer. */
  fundedBy: z
    .object({
      address: Address,
      kind: z.enum(['exchange', 'wallet', 'deployer', 'unknown']),
      label: z.string().nullable(),
      at: IsoTime.nullable(),
    })
    .nullable()
    .optional(),
  /** Transfers to or from token creators that SCRY flagged as rug; 0 means "No transfers". */
  rugDeployerTransfers: z.number().int().min(0).nullable().optional(),
  /** "Past calls": tokens for which SCRY users built this wallet's Post-Time Alignment. */
  pastCalls: z.object({ total: z.number().int().min(0), stillHeld: z.number().int().min(0) }).nullable().optional(),
  /** "You": only when the request has `viewer`. */
  viewer: z
    .object({
      sharedTokens: z.array(z.object({ mint: Address, symbol: z.string().nullable() })).max(10),
      heldCalls: z.number().int().min(0).nullable(),
    })
    .nullable()
    .optional(),
  recentTrades: z.array(TradeRow).max(10).optional(),
});

/** wallet is for the "You" block. */
export const XrayRwaQuery = z.object({ wallet: Address.optional() });
export const XrayRwaResponse = z.object({
  query: z.string(),
  asset: z.object({ id: z.string(), name: z.string(), symbol: z.string() }),
  aggregatedPriceUsd: z.number().nullable(),
  marketClosed: z.boolean(),
  tokens: z.array(
    z.object({
      mint: Address,
      issuer: z.string(),
      symbol: z.string(),
      priceUsd: z.number().nullable(),
      premiumPct: z.number().nullable(),
      topPoolReserveUsd: z.number().nullable(),
    }),
  ),
  chart: z.array(PricePoint),
  dataAsOf: IsoTime,
  sources: z.array(Source).min(1),
  verdict: Assessment.nullable().optional(),
  change24hPct: z.number().nullable().optional(),
  /** "Backing" and "Redeemable": phrases from CoinGecko RWA data. */
  backing: I18n.nullable().optional(),
  redeemable: I18n.nullable().optional(),
  liveFlow: LiveFlow.nullable().optional(),
  /** "You": only when the request has `wallet`; an empty list means the user holds no tokens of the asset. */
  personal: z
    .object({ holdings: z.array(z.object({ mint: Address, amount: z.number(), valueUsd: z.number().nullable() })) })
    .nullable()
    .optional(),
});

export type EntityInput = z.infer<typeof EntityInput>;
export type XrayTokenResponse = z.infer<typeof XrayTokenResponse>;
export type XrayTickerResponse = z.infer<typeof XrayTickerResponse>;
export type XrayWalletResponse = z.infer<typeof XrayWalletResponse>;
export type XrayRwaResponse = z.infer<typeof XrayRwaResponse>;
export type TradeRow = z.infer<typeof TradeRow>;
export type ResolveResponse = z.infer<typeof ResolveResponse>;
