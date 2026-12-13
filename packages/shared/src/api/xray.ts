// X-Ray: токен (быстрый/глубокий), тикер (клоны), кошелёк (Shiller X-Ray + PTA), RWA, resolve.
// SPEC §5.4 (493-520), §5.5 (522-583), §5.6 (585-593), §5.8 (604-609), §4.6 (308-319).
import { z } from 'zod';
import { Address, Dex, I18n, IsoTime, Level, PricePoint, Source } from './common';
import { Fact, Verdict } from './verdict';

// ---- resolve ----
/** Сущность на проводе: то, что извлёк клиент (§4.4). Текст переписки не отправляется. */
export const EntityInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('address'), value: Address, ocrVariants: z.array(Address).max(64).optional() }),
  z.object({ kind: z.literal('truncated'), prefix: z.string().min(3).max(8), suffix: z.string().min(3).max(8) }),
  z.object({ kind: z.literal('ticker'), symbol: z.string().min(1).max(15) }),
  z.object({ kind: z.literal('link'), url: z.url() }),
]);
export const ResolveRequest = z.object({
  entities: z.array(EntityInput).min(1).max(50),
  /** Тикеры рядом с обрезанным адресом — контекст для §5.4.3 п.3. */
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
  index: z.number().int().min(0), // индекс во входном entities[]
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

// ---- поля макетов v2 (ADR-0024): все необязательные, нет поля — UI не показывает блок ----
/** Сделка в ленте: «Recent trades» кошелька, «Live flow» токена и RWA. */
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
/** «Live flow»: доля покупок по объёму за окно сервера и последние сделки пула. */
export const LiveFlow = z.object({ buyShare: z.number().min(0).max(1), trades: z.array(TradeRow).max(20) });
/** Оценка SCRY для сущности без минта (кошелёк, RWA-актив): уровень, счёт, фраза. Не поле CoinGecko. */
export const Assessment = z.object({
  level: Level,
  score: z.number().int().min(0).max(100),
  headline: I18n,
  computedBy: z.literal('SCRY'),
});

// ---- token ----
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
  /** Пул поддерживается Escape Hatch (PumpSwap / DAMM v2), §4.8. */
  guardSupported: z.boolean(),
  /** «Price · 1h»: цена топ-пула за последний час (OHLCV minute), по возрастанию времени. ADR-0024. */
  price1h: z.array(PricePoint).max(120).optional(),
});
export const RadarSummary = z.object({
  mint: Address,
  checks1h: z.number().int(),
  checks24h: z.number().int(),
  sgtCheckers24h: z.number().int(),
  votes: z.object({ danger: z.number().int(), clone: z.number().int(), safe: z.number().int() }),
  savingFlags: z.number().int(),
  /** Подтверждённые флаги для чаевых SKR (§9.4–9.5, ADR-0011); автор не раскрывается (§11.3). */
  savingFlagIds: z.array(z.object({ id: z.string(), confirmedAt: IsoTime })).max(5).optional(),
});
/** Персональный контекст §4.6 п.3 — только если в запросе передан `wallet`. */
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

// ---- ticker: «Оригинал и клоны» §5.4.2 ----
export const CloneCandidate = Candidate.extend({
  priceUsd: z.number().nullable(),
  ageHours: z.number().nullable(),
  holders: z.number().int().nullable(),
  coingeckoCoinId: z.string().nullable(),
  score: z.number(),
  status: z.enum(['ORIGINAL', 'CLONE']),
  /** Уровень кандидата (значок в списке тикера) и строка-описание. ADR-0024. */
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

// ---- wallet: Shiller X-Ray + Post-Time Alignment §5.6 ----
export const TokenPnl = z.object({ mint: Address, symbol: z.string().nullable(), realizedPnlUsd: z.number() });
/** viewer — кошелёк пользователя для блока «You» (ADR-0024). */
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
      firstBuyOffsetSec: z.number().nullable(), // < 0 — купил до поста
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
  // ---- ADR-0024 ----
  verdict: Assessment.extend({ kind: z.enum(['TRADER', 'SHILLER', 'UNKNOWN']) }).nullable().optional(),
  /** PnL за 30 дней: реализованный итог, накопительный ряд [ms, usd], число сделок, доля прибыльных сделок. */
  pnl30d: z
    .object({
      realizedUsd: z.number(),
      series: z.array(PricePoint).max(60),
      trades: z.number().int().min(0),
      winRate: z.number().min(0).max(1).nullable(),
    })
    .nullable()
    .optional(),
  /** «Funded by»: первый входящий SOL-перевод. */
  fundedBy: z
    .object({
      address: Address,
      kind: z.enum(['exchange', 'wallet', 'deployer', 'unknown']),
      label: z.string().nullable(),
      at: IsoTime.nullable(),
    })
    .nullable()
    .optional(),
  /** Переводы с/на создателей токенов, которые SCRY пометил как rug; 0 — «No transfers». */
  rugDeployerTransfers: z.number().int().min(0).nullable().optional(),
  /** «Past calls»: токены, по которым пользователи SCRY строили Post-Time Alignment этого кошелька. */
  pastCalls: z.object({ total: z.number().int().min(0), stillHeld: z.number().int().min(0) }).nullable().optional(),
  /** «You»: только при `viewer` в запросе. */
  viewer: z
    .object({
      sharedTokens: z.array(z.object({ mint: Address, symbol: z.string().nullable() })).max(10),
      heldCalls: z.number().int().min(0).nullable(),
    })
    .nullable()
    .optional(),
  recentTrades: z.array(TradeRow).max(10).optional(),
});

// ---- RWA §5.8 ----
/** wallet — для блока «You» (ADR-0024). */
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
  // ---- ADR-0024 ----
  verdict: Assessment.nullable().optional(),
  change24hPct: z.number().nullable().optional(),
  /** «Backing» и «Redeemable» — фразы по данным CoinGecko RWA. */
  backing: I18n.nullable().optional(),
  redeemable: I18n.nullable().optional(),
  liveFlow: LiveFlow.nullable().optional(),
  /** «You»: только при `wallet` в запросе; пустой список — токенов актива нет. */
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
