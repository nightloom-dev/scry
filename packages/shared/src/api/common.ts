// Общие примитивы контракта API v1 (SPEC §5.2). Изменение = ADR + сообщение соседу (ADR-0003).
import { z } from 'zod';

export const Address = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'base58 address');
export const Signature = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/, 'base58 signature');
/** Целое число атомов (u64) строкой: JSON number теряет точность выше 2^53. */
export const Atoms = z.string().regex(/^\d+$/, 'integer atoms');
export const IsoTime = z.iso.datetime({ offset: true });
export const Cluster = z.enum(['mainnet', 'devnet']);
export const Level = z.enum(['CLEAN', 'CAUTION', 'DANGER']);
export const Dex = z.enum(['pumpswap', 'damm_v2', 'other']);
export const Sensitivity = z.enum(['quiet', 'normal', 'combat']);

/** Текст через i18n-ключ: клиент рендерит `t(key, params)` (§1.2, §5.5.4). */
export const I18n = z.object({
  key: z.string().min(1),
  params: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
});

/** Источник факта: эндпоинт CoinGecko/RPC и время получения (§4.6, AC-8). */
export const Source = z.object({ endpoint: z.string().min(1), fetchedAt: IsoTime });

export const ApiError = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export const TxPurpose = z.enum([
  'buy', 'arm', 'update', 'cancel', 'exit', 'receipt_memo', 'tip', 'purchase',
]);
/** Неподписанная транзакция от сервера: base64 сериализованная v0-транзакция без подписей (§4.7). */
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
