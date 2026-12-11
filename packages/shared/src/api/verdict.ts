// Verdict и Fact — SPEC §5.5.5 (566-581). Вычисляет SCRY, не поле CoinGecko.
import { z } from 'zod';
import { Address, I18n, IsoTime, Level, Source } from './common';

export const TokenStatus = z.enum(['ORIGINAL', 'CLONE', 'RWA', 'LAUNCHPAD', 'GRADUATED', 'UNKNOWN']);
export const FactSeverity = z.enum(['critical', 'warn', 'info', 'positive']);
export const FactGroup = z.enum(['creator', 'liquidity', 'smart_money', 'crowd', 'flow', 'context', 'community']);
export const ActorRole = z.enum(['creator', 'top_holder', 'top_trader', 'lp', 'unknown']);

export const Fact = z.object({
  rule: z.string(), // R01…R21 или ключ позитивного факта
  severity: FactSeverity,
  group: FactGroup,
  title: I18n,
  detail: I18n.optional(),
  actors: z.array(z.object({ address: Address, role: ActorRole, label: z.string().optional() })).optional(),
  sources: z.array(Source).min(1),
});

export const Verdict = z.object({
  id: z.string(),
  mint: Address,
  level: Level,
  score: z.number().int().min(0).max(100),
  status: TokenStatus,
  headline: I18n,
  facts: z.array(Fact),
  partial: z.boolean(),
  computedBy: z.literal('SCRY'),
  dataAsOf: IsoTime,
  rulesVersion: z.string(),
});

export type Fact = z.infer<typeof Fact>;
export type Verdict = z.infer<typeof Verdict>;
export type TokenStatus = z.infer<typeof TokenStatus>;
