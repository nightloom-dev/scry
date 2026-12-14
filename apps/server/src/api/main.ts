import { memoMintAccount } from '../xray/mint-memo.js';
import { drizzle } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import { getSeekerGenesisTokens } from '@solana-mobile/skr-genesis-token';
import { address } from '@solana/kit';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import postgres from 'postgres';
import { CgClient, CreditGovernor } from '../cg/client.js';
import { pgStore } from '../discover/store.js';
import { ed25519Key, loadConfig, parseTrustProxy, REDIS_OPTIONS } from '../config.js';
import { loadDrillPacks, packsDir } from '../drill/packs.js';
import { createClusterRpc, hasMainnetRpc } from '../rpc/client.js';
import { heliusUpstream } from '../rpc/routes.js';
import { loadIdl } from '../guard/ix.js';
import { createJupiter } from '../trade/jupiter.js';
import { createFindPool } from '../trade/routes.js';
import { readHeartbeat } from '../worker/heartbeat.js';
import { runMigrations } from '../db/migrate.js';
import { drizzleRwaStore } from '../xray/rwa.store.js';
import { buildApp } from './app.js';
import { errName } from './log.js';

const cfg = loadConfig();
await runMigrations(cfg.DATABASE_URL);
const pg = postgres(cfg.DATABASE_URL);
const db = drizzle(pg);
const redis = new Redis(cfg.REDIS_URL, REDIS_OPTIONS);
if (!cfg.JWT_PRIVATE_KEY) throw new Error('invalid config: JWT_PRIVATE_KEY');
const jwtKey = ed25519Key('JWT_PRIVATE_KEY', cfg.JWT_PRIVATE_KEY);
const receiptKey = cfg.RECEIPT_SIGNING_KEY ? ed25519Key('RECEIPT_SIGNING_KEY', cfg.RECEIPT_SIGNING_KEY) : undefined;
const clusterRpc = createClusterRpc(cfg);
const rpc = clusterRpc('mainnet');
const trustProxy = parseTrustProxy(cfg.TRUST_PROXY);
// one daily counter for api and worker (Redis)
const governor = new CreditGovernor(cfg.CG_DAILY_CREDIT_BUDGET, Date.now, { redis });
await governor.start();
const cg = new CgClient({
  apiKey: cfg.COINGECKO_API_KEY,
  cache: redis,
  governor,
  log: (m, e) => app.log.warn({ errName: errName(e) }, m),
});
const mintAccount = memoMintAccount(async (mint: string) => {
  const acc = (await rpc.getAccountInfo(address(mint), { encoding: 'base64' }).send()).value;
  return acc ? { owner: String(acc.owner), dataB64: acc.data[0] } : null;
});
// the app's own logger does not exist yet while the packs load
const startLog = pino();
const drillPacks = loadDrillPacks(packsDir(cfg.DRILL_PACKS_DIR), {
  allowSynthetic: cfg.DRILL_ALLOW_SYNTHETIC === '1',
  log: { warn: (o, m) => startLog.warn(o, m) },
});
const app = buildApp({
  drill: { packs: drillPacks, packSlug: cfg.DRILL_PACK },
  cg,
  discover: { cache: redis, store: pgStore(db) },
  xray: { dexIds: cfg.CG_DEX_IDS, rwa: drizzleRwaStore(db), mintAccount },
  resolve: { rpc: clusterRpc, db },
  trade: {
    db,
    cg,
    rpc: clusterRpc,
    jupiter: cfg.JUPITER_API_KEY ? createJupiter({ apiKey: cfg.JUPITER_API_KEY }) : undefined,
    mainnetRpc: hasMainnetRpc(cfg),
    idl: loadIdl(),
    programId: cfg.SCRY_GUARD_PROGRAM_ID,
    findPool: createFindPool(db, cfg.DEVNET_DAMM_POOLS),
    heartbeat: () => readHeartbeat(redis),
  },
  receipts: {
    key: receiptKey,
    baseUrl: (cfg.RECEIPT_BASE_URL ?? new URL(cfg.SIWS_URI).origin).replace(/\/+$/, ''),
    cluster: cfg.RECEIPT_CLUSTER,
  },
  skr: { mint: cfg.SKR_MINT, cluster: cfg.SKR_CLUSTER, premiumMin: cfg.SKR_PREMIUM_MIN },
  pingDb: () => db.execute(sql`select 1`),
  pingRedis: () => redis.ping(),
  rpcUpstream: heliusUpstream(cfg),
  auth: {
    db, redis, jwtKey,
    sgtMints: async (a) => (await getSeekerGenesisTokens(rpc, address(a))).map((t) => t.mint),
    domain: cfg.SIWS_DOMAIN, uri: cfg.SIWS_URI,
  },
}, { logger: true, trustProxy });

// last resort only: a promise read after another await gets its handler when it starts (`started` in xray/deep.ts,
// `search` in resolve/resolve.ts, `crowdP` in discover/filters.ts); log the name, never the error
// (it may quote request data)
process.on('unhandledRejection', (e) => app.log.error({ errName: errName(e) }, 'unhandled rejection'));
const stop = async () => { await app.close(); await governor.stop(); redis.disconnect(); await pg.end(); };
// a failed stop must not leave open connections holding the process
const shutdown = () => void stop().catch((e: Error | null) => {
  app.log.error({ errName: e?.name }, 'shutdown failed');
  process.exit(1);
});
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
await app.listen({ port: cfg.PORT, host: cfg.HOST });
