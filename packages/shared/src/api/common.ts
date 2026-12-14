// Shared primitives of the API v1 contract. Changing them requires an ADR (ADR-0003).
import { z } from 'zod';

export const Address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'base58 address');
export const Signature = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/, 'base58 signature');
/** Integer atoms (u64) as a string: a JSON number loses precision above 2^53. */
export const Atoms = z.string().regex(/^\d+$/, 'integer atoms');
export const IsoTime = z.iso.datetime({ offset: true });
export const Cluster = z.enum(['mainnet', 'devnet']);
export const Level = z.enum(['CLEAN', 'CAUTION', 'DANGER']);
export const Dex = z.enum(['pumpswap', 'damm_v2', 'other']);
export const Sensitivity = z.enum(['quiet', 'normal', 'combat']);

/** Text via an i18n key: the client renders `t(key, params)`. */
export const I18n = z.object({
  key: z.string().min(1),
  params: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
});

/** Fact source: the CoinGecko/RPC endpoint and the time it was fetched. */
export const Source = z.object({ endpoint: z.string().min(1), fetchedAt: IsoTime });

export const ApiError = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export const TxPurpose = z.enum([
  'buy', 'arm', 'update', 'cancel', 'exit', 'receipt_memo', 'tip', 'purchase',
]);
/** Unsigned transaction from the server: base64-serialized v0 transaction without signatures. */
export const UnsignedTx = z.object({
  purpose: TxPurpose,
  tx: z.string().min(1),
  description: I18n,
  refId: z.string().optional(),
});
export const TxBundle = z.object({ cluster: Cluster, transactions: z.array(UnsignedTx).min(1) });
export const Ok = z.object({ ok: z.literal(true) });
export const PricePoint = z.tuple([z.number(), z.number()]); // [unix ms, usd]

export type Cluster = z.infer<typeof Cluster>;
export type Level = z.infer<typeof Level>;
export type I18n = z.infer<typeof I18n>;
export type ApiError = z.infer<typeof ApiError>;
export type UnsignedTx = z.infer<typeof UnsignedTx>;
export type TxBundle = z.infer<typeof TxBundle>;
