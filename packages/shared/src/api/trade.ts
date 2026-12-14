// Trades, exit, Guard, transaction confirmation.
import { z } from 'zod';
import { Address, Atoms, Cluster, Dex, I18n, IsoTime, Level, Sensitivity, Signature, TxBundle, TxPurpose } from './common';

const FloorPct = z.number().min(15).max(60);
/** Arm parameters: Stage A floor in % below the current price, Stage B, sensitivity. Inside Guard these are the final values. */
export const ArmParams = z.object({
  floorPct: FloorPct,
  stageB: z.boolean(),
  sensitivity: Sensitivity,
});
/** Arm request: with floorPct null the server computes the default floor, clamp(2.5σ15, 15%, 50%) (ADR-0008). */
export const ArmRequest = ArmParams.extend({ floorPct: FloorPct.nullable() });

export const TradeQuoteRequest = z.object({
  mint: Address,
  cluster: Cluster,
  wallet: Address,
  amount: z.object({ value: z.number().positive(), unit: z.enum(['USD', 'SOL']) }),
  slippageBps: z.number().int().min(1).max(5000).optional(),
  /** null: buy only; otherwise `[buyTx, armTx]` in one batch. */
  arm: ArmRequest.nullable(),
});
export const PriceCheck = z.enum(['OK', 'WARN', 'BLOCK']);
export const TradeQuoteResponse = z.object({
  quoteId: z.string(),
  mint: Address,
  inLamports: Atoms,
  outAmount: Atoms, // = protected_amount when armed
  outDecimals: z.number().int(),
  expectedOutUi: z.number().nullable(), // at the CoinGecko price; null when there is no reference
  quotedOutUi: z.number(),
  deviationBps: z.number().nullable(),
  priceImpactPct: z.number(),
  refPriceUsd: z.number().nullable(),
  check: PriceCheck,
  checkReasons: z.array(I18n),
  lossUsd: z.number().nullable(),
  verdictLevel: Level.nullable(),
  guardSupported: z.boolean(),
  floorPct: FloorPct.nullable(), // final arm floor (ADR-0008); null when not armed
  bundle: TxBundle.nullable(), // null on BLOCK
  expiresAt: IsoTime,
  /** "Fee ≈": network + priority + route fee, USD. */
  feeUsd: z.number().nullable().optional(),
});

export const ExitTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('position'), mint: Address }),
  z.object({ kind: z.literal('incident'), incidentId: z.string() }),
  z.object({ kind: z.literal('all') }),
]);
export const ExitPrepareRequest = z.object({ target: ExitTarget, pct: z.number().min(1).max(100), cluster: Cluster, wallet: Address });
export const ExitPrepareResponse = z.object({ bundle: TxBundle, expectedOutUsd: z.number().nullable() });

export const GuardStatus = z.enum(['ARMED', 'NEEDS_RESIGN', 'CALL_ONLY', 'EXECUTED', 'CANCELLED']);
export const Guard = z.object({
  id: z.string(), // Guard PDA (or the watch id for CALL_ONLY)
  mint: Address,
  symbol: z.string().nullable(),
  logoUrl: z.url().nullable(),
  pool: Address.nullable(),
  dex: Dex,
  cluster: Cluster,
  status: GuardStatus,
  params: ArmParams,
  protectedAmount: Atoms,
  armedAt: IsoTime,
  executedTx: Signature.nullable(),
  savedUsd: z.number().nullable(),
});
export const GuardsQuery = z.object({ cluster: Cluster });
export const GuardsResponse = z.object({ guards: z.array(Guard), heartbeatAt: IsoTime.nullable() });
export const GuardPrepareRequest = z.object({ mint: Address, cluster: Cluster, wallet: Address, params: ArmRequest, amount: Atoms.optional() });
export const GuardUpdateRequest = z.object({ params: ArmRequest, amount: Atoms.optional() });
/** floorPct is the final floor for prepare/update (ADR-0008); cancel has none. */
export const GuardPrepareResponse = z.object({ bundle: TxBundle, floorPct: FloorPct.optional() });

export const TxConfirmRequest = z.object({ signature: Signature, purpose: TxPurpose, refId: z.string().optional(), cluster: Cluster });
export const TxConfirmResponse = z.object({
  status: z.enum(['confirmed', 'failed', 'pending']),
  refId: z.string().nullable(),
  /** Buy execution (purpose buy, status confirmed): amount actually received and the execution price. */
  fill: z.object({ outUi: z.number(), priceUsd: z.number().nullable() }).nullable().optional(),
});

export type ArmParams = z.infer<typeof ArmParams>;
export type ArmRequest = z.infer<typeof ArmRequest>;
export type TradeQuoteResponse = z.infer<typeof TradeQuoteResponse>;
export type Guard = z.infer<typeof Guard>;
export type GuardStatus = z.infer<typeof GuardStatus>;
