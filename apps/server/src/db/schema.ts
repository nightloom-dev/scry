import { GuardStatus } from '@scry/shared';
import { sql } from 'drizzle-orm';
import {
  bigint, boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

// SPEC §10. Types beyond the spec's key fields are a minimal guess; refine with the owning feature.
const ts = (name: string) => timestamp(name, { withTimezone: true });
const id = () => uuid('id').defaultRandom().primaryKey();
const created = () => ts('created_at').notNull().defaultNow();

export const users = pgTable('users', {
  wallet: text('wallet').primaryKey(), locale: text('locale'), createdAt: created(), deletedAt: ts('deleted_at'),
});

export const installs = pgTable('installs', {
  installToken: text('install_token').primaryKey(), platform: text('platform'), appVersion: text('app_version'),
  wallet: text('wallet'), // set at SIWS verify: the wallet this install signed in with
  lastSeen: ts('last_seen').notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  refreshHash: text('refresh_hash').primaryKey(), wallet: text('wallet').notNull(),
  expiresAt: ts('expires_at').notNull(), revoked: boolean('revoked').notNull().default(false),
});

export const devices = pgTable('devices', {
  id: id(), wallet: text('wallet'), installToken: text('install_token').notNull().unique(),
  fcmToken: text('fcm_token').notNull().unique(), locale: text('locale'),
  alarmPrefs: jsonb('alarm_prefs').notNull().default({}),
});

export const sgtClaims = pgTable('sgt_claims', {
  sgtMint: text('sgt_mint').primaryKey(), wallet: text('wallet').notNull(), verifiedAt: ts('verified_at').notNull().defaultNow(),
});

export const tokenIndex = pgTable('token_index', {
  mint: text('mint').primaryKey(), symbol: text('symbol').notNull(), name: text('name'),
  prefix8: text('prefix8').notNull(), suffix8: text('suffix8').notNull(), source: text('source').notNull(),
  firstSeen: ts('first_seen').notNull().defaultNow(), lastSeen: ts('last_seen').notNull().defaultNow(),
}, (t) => [
  index('token_index_prefix8_idx').on(t.prefix8),
  index('token_index_suffix8_idx').on(t.suffix8),
  index('token_index_symbol_lower_idx').on(sql`lower(${t.symbol})`),
]);

export const rwaMints = pgTable('rwa_mints', {
  mint: text('mint').primaryKey(), rwaId: text('rwa_id').notNull(), issuerId: text('issuer_id').notNull(),
  symbol: text('symbol'), updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const xrayVerdicts = pgTable('xray_verdicts', {
  id: id(), mint: text('mint').notNull(), level: text('level').notNull(), score: integer('score').notNull(),
  payload: jsonb('payload').notNull(), hash: text('hash').notNull().unique(),
  rulesVersion: text('rules_version').notNull(), createdAt: created(),
});

export const xrayViews = pgTable('xray_views', {
  sgtMint: text('sgt_mint').notNull(), mint: text('mint').notNull(), hourBucket: ts('hour_bucket').notNull(),
}, (t) => [primaryKey({ columns: [t.sgtMint, t.mint, t.hourBucket] })]);

export const receipts = pgTable('receipts', {
  hash: text('hash').primaryKey(), verdictId: uuid('verdict_id').notNull().references(() => xrayVerdicts.id),
  wallet: text('wallet'), memoSignature: text('memo_signature'), createdAt: created(),
});

export const votes = pgTable('votes', {
  sgtMint: text('sgt_mint').notNull(), mint: text('mint').notNull(), label: text('label').notNull(),
  wallet: text('wallet').notNull(), priceAtVote: text('price_at_vote'), createdAt: created(),
  // public flag id (SKR tips, ADR-0011); liquidity_at_vote: USD reserve of the token when the vote was cast (SPEC 9.4)
  id: text('id').notNull().unique().default(sql`gen_random_uuid()::text`), liquidityAtVote: doublePrecision('liquidity_at_vote'),
  updatedAt: ts('updated_at').notNull().defaultNow(), confirmedAt: ts('confirmed_at'),
}, (t) => [primaryKey({ columns: [t.sgtMint, t.mint] })]);

export const tips = pgTable('tips', {
  signature: text('signature').primaryKey(), voteRef: text('vote_ref').notNull(),
  fromWallet: text('from_wallet').notNull(), toWallet: text('to_wallet').notNull(), amount: bigint('amount', { mode: 'bigint' }).notNull(),
});

export const watches = pgTable('watches', {
  id: id(), wallet: text('wallet').notNull(), mint: text('mint').notNull(), pool: text('pool'), // nullable: call_only watches may have no pool (Guard.pool is nullable in the contract)
  dex: text('dex').notNull(), cluster: text('cluster').notNull(),
  mode: text('mode', { enum: ['auto', 'call_only', 'pin'] }).notNull(),
  sensitivity: text('sensitivity').notNull(), status: text('status', { enum: GuardStatus.options as [GuardStatus, ...GuardStatus[]] }).notNull(),
  guardPda: text('guard_pda'), floorQ64: text('floor_q64'), stageB: boolean('stage_b').notNull().default(false),
  bTriggerBps: integer('b_trigger_bps'), protectedAmount: bigint('protected_amount', { mode: 'bigint' }),
  armedSignature: text('armed_signature'),
  floorPct: doublePrecision('floor_pct'), armedAt: ts('armed_at'), // Guard.params.floorPct and Guard.armedAt of the API
}, (t) => [
  // active = not finished (SPEC §10, §4.9)
  uniqueIndex('watches_active_uq').on(t.wallet, t.mint, t.cluster).where(sql`${t.status} not in ('EXECUTED', 'CANCELLED')`),
]);

export const insiderSets = pgTable('insider_sets', {
  mint: text('mint').primaryKey(), addresses: jsonb('addresses').notNull(), computedAt: ts('computed_at').notNull().defaultNow(),
  // beyond SPEC 10: what the detector needs again after a restart: { creator, creatorBalance, topHolders: {wallet: balance}, supply }
  meta: jsonb('meta'),
});

export const incidents = pgTable('incidents', {
  id: id(), watchId: uuid('watch_id').notNull().references(() => watches.id), level: text('level').notNull(),
  signals: jsonb('signals').notNull(), headline: jsonb('headline').notNull(),
  startedAt: ts('started_at').notNull().defaultNow(), callStatus: text('call_status').notNull(),
  executionId: uuid('execution_id'),
  // ring state lives on the row (events are only the log): the sweeps compare and claim these columns
  lastRingAt: ts('last_ring_at'), ringCount: integer('ring_count').notNull().default(0),
  savedUsdEst: text('saved_usd_est'), resolvedAt: ts('resolved_at'),
}, (t) => [
  // one open incident per watch (SPEC 5.1: survives a worker restart); the detector resolves a stale one before it opens the next
  uniqueIndex('incidents_open_watch_uq').on(t.watchId).where(sql`${t.resolvedAt} is null`),
]);

export const incidentEvents = pgTable('incident_events', {
  id: id(), incidentId: uuid('incident_id').notNull().references(() => incidents.id),
  ts: ts('ts').notNull().defaultNow(), kind: text('kind').notNull(), data: jsonb('data').notNull(),
  seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity().notNull(), // insertion order: the tiebreak for equal `ts`
});

export const executions = pgTable('executions', {
  id: id(), watchId: uuid('watch_id').notNull().references(() => watches.id),
  incidentId: uuid('incident_id').references(() => incidents.id), stage: text('stage').notNull(),
  signature: text('signature').notNull().unique(), status: text('status').notNull(),
  amountIn: bigint('amount_in', { mode: 'bigint' }), amountOut: bigint('amount_out', { mode: 'bigint' }),
  latencyMs: integer('latency_ms'),
});

export const drills = pgTable('drills', {
  id: id(), wallet: text('wallet').notNull(), packSlug: text('pack_slug').notNull(), drillMint: text('drill_mint'),
  drillPool: text('drill_pool'), status: text('status').notNull(), startedAt: ts('started_at'), result: jsonb('result'),
  createdAt: created(), // limits (10 min / 24 h) and the 24 h cleanup count from it
});

export const skrPayments = pgTable('skr_payments', {
  signature: text('signature').primaryKey(), wallet: text('wallet').notNull(), purpose: text('purpose').notNull(),
  amount: bigint('amount', { mode: 'bigint' }).notNull(), orderId: text('order_id'), verifiedAt: ts('verified_at'),
});

export const entitlements = pgTable('entitlements', {
  wallet: text('wallet').primaryKey(), tier: text('tier').notNull(), source: text('source').notNull(), expiresAt: ts('expires_at'),
});

export const creditsUsage = pgTable('credits_usage', {
  day: text('day').notNull(), priority: text('priority').notNull(),
  restCalls: integer('rest_calls').notNull().default(0), wsMessages: integer('ws_messages').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.day, t.priority] })]);

export const auditLog = pgTable('audit_log', {
  id: id(), wallet: text('wallet'), action: text('action').notNull(), data: jsonb('data'), ts: ts('ts').notNull().defaultNow(),
});

// Post-Time Alignment requests: one row per (examined wallet, token); the memory behind the wallet X-Ray "Past calls" (ADR-0024). No requester data.
export const walletCalls = pgTable('wallet_calls', {
  wallet: text('wallet').notNull(), mint: text('mint').notNull(),
  postTs: ts('post_ts').notNull(), firstAskedAt: ts('first_asked_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.wallet, t.mint] })]);
