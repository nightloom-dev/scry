// Discover, Crowd Radar, квитанции, SKR, режим судьи. SPEC §5.10 (630-640), §8.2 (869-897), §9 (918-955).
import { z } from 'zod';
import { Address, Atoms, I18n, IsoTime, Level, Signature, TxBundle } from './common';

export const DiscoverFilter = z.enum(['fresh', 'lp_dumps', 'clean_gainers', 'stocks', 'radar']);
export const DiscoverQuery = z.object({ filter: DiscoverFilter });
export const DiscoverResponse = z.object({
  filter: DiscoverFilter,
  items: z.array(
    z.object({
      mint: Address,
      symbol: z.string(),
      name: z.string(),
      logoUrl: z.url().nullable(),
      priceUsd: z.number().nullable(),
      change24hPct: z.number().nullable(),
      level: Level.nullable(),
      note: I18n.nullable(),
    }),
  ),
  updatedAt: IsoTime,
});

export const RadarVoteRequest = z.object({ mint: Address, label: z.enum(['danger', 'clone', 'safe']) });
export const RadarVoteResponse = z.object({ weighted: z.boolean() });

export const ReceiptRequest = z.object({ verdictId: z.string() });
export const ReceiptResponse = z.object({
  hash: z.string(),
  url: z.url(),
  payload: z.object({
    v: z.literal(1),
    mint: Address,
    level: Level,
    score: z.number().int(),
    headlineKey: z.string(),
    factsDigest: z.string(),
    verdictHash: z.string(),
    dataAsOf: IsoTime,
    issuedAt: IsoTime,
  }),
  signature: z.string(), // ed25519 сервера, base58
  memo: TxBundle, // необязательная фиксация on-chain
});

export const SkrStatusResponse = z.object({
  balance: Atoms,
  decimals: z.number().int(),
  staked: Atoms.nullable(), // null — стейк не декодируется (§9.5)
  tier: z.enum(['free', 'premium']),
  premiumReason: z.enum(['sgt', 'skr', 'paid']).nullable(),
  limits: z.object({ deepXrayPerDay: z.number().int().nullable(), guards: z.number().int(), watches: z.number().int() }),
});
export const SkrTipRequest = z.object({ flagId: z.string(), amount: z.union([z.literal(10), z.literal(50), z.literal(100)]) });
export const SkrPurchaseRequest = z.object({ plan: z.literal('premium_30d') });
export const SkrPrepareResponse = z.object({ bundle: TxBundle, orderId: z.string().nullable() });

// ---- режим судьи §8.2 ----
export const DrillSetupRequest = z.object({ wallet: Address });
export const DrillSetupResponse = z.object({
  drillId: z.string(),
  mint: Address,
  symbol: z.string(),
  pool: Address,
  pack: z.object({ id: z.string(), title: z.string(), incidentDate: IsoTime, sourceSymbol: z.string(), dex: z.string() }),
  fundedLamports: Atoms,
  fundingTx: Signature.nullable(),
});
export const DrillStatus = z.enum(['ready', 'running', 'triggered', 'executed', 'failed']);
export const DrillResponse = z.object({
  id: z.string(),
  status: DrillStatus,
  startedAt: IsoTime.nullable(),
  timeline: z.array(z.object({ t: z.number(), kind: z.string(), text: I18n })),
  incidentId: z.string().nullable(),
  executionTx: Signature.nullable(),
  savedPer100Usd: z.number().nullable(), // вычисление SCRY по drill pack
});

export type DiscoverResponse = z.infer<typeof DiscoverResponse>;
export type DrillResponse = z.infer<typeof DrillResponse>;
export type DrillSetupResponse = z.infer<typeof DrillSetupResponse>;
