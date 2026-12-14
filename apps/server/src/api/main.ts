import { memoMintAccount } from '../xray/mint-memo.js';
import { drizzle } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import { createPrivateKey } from 'node:crypto';
import { getSeekerGenesisTokens } from '@solana-mobile/skr-genesis-token';
import { address } from '@solana/kit';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { CgClient, CreditGovernor } from '../cg/client.js';
import { pgStore } from '../discover/store.js';
import { loadConfig, parseTrustProxy, REDIS_OPTIONS } from '../config.js';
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

const cfg = loadConfig();
await runMigrations(cfg.DATABASE_URL);
const pg = postgres(cfg.DATABASE_URL);
const db = drizzle(pg);
const redis = new Redis(cfg.REDIS_URL, REDIS_OPTIONS);
if (!cfg.JWT_PRIVATE_KEY) throw new Error('invalid config: JWT_PRIVATE_KEY');
const jwtKey = createPrivateKey(cfg.JWT_PRIVATE_KEY.replaceAll('\\n', '\n'));
if (jwtKey.asymmetricKeyType !== 'ed25519') throw new Error('invalid config: JWT_PRIVATE_KEY must be an Ed25519 key');
const receiptKey = (() => {
  if (!cfg.RECEIPT_SIGNING_KEY) return undefined;
  try {
    const k = createPrivateKey(cfg.RECEIPT_SIGNING_KEY.replaceAll('\\n', '\n'));
    if (k.asymmetricKeyType === 'ed25519') return k;
  } catch { /* the message below names the variable only: the error text may quote the key */ }
  throw new Error('invalid config: RECEIPT_SIGNING_KEY must be an Ed25519 PKCS8 PEM key');
})();
const clusterRpc = createClusterRpc(cfg);
const rpc = clusterRpc('mainnet');
const trustProxy = parseTrustProxy(cfg.TRUST_PROXY);
const governor = new CreditGovernor(cfg.CG_DAILY_CREDIT_BUDGET, Date.now, { redis }); // one daily counter for api and worker (Redis)
await governor.start();
const cg = new CgClient({ apiKey: cfg.COINGECKO_API_KEY, cache: redis, governor, log: (m, e) => app.log.warn({ errName: (e as Error)?.name }, m) });
const mintAccount = memoMintAccount(async (mint: string) => {
  const acc = (await rpc.getAccountInfo(address(mint), { encoding: 'base64' }).send()).value;
  return acc ? { owner: String(acc.owner), dataB64: acc.data[0] } : null;
});
const drillPacks = loadDrillPacks(packsDir(cfg.DRILL_PACKS_DIR), { allowSynthetic: cfg.DRILL_ALLOW_SYNTHETIC === '1', log: { warn: (o, m) => console.warn(m, o) } });
const app = buildApp({ drill: { packs: drillPacks, packSlug: cfg.DRILL_PACK }, cg, discover: { cache: redis, store: pgStore(db) }, xray: { dexIds: cfg.CG_DEX_IDS, rwa: drizzleRwaStore(db), mintAccount }, resolve: { rpc: clusterRpc, db },
  trade: { db, cg, rpc: clusterRpc, jupiter: cfg.JUPITER_API_KEY ? createJupiter({ apiKey: cfg.JUPITER_API_KEY }) : undefined, mainnetRpc: hasMainnetRpc(cfg), idl: loadIdl(), programId: cfg.SCRY_GUARD_PROGRAM_ID, findPool: createFindPool(db, cfg.DEVNET_DAMM_POOLS), heartbeat: () => readHeartbeat(redis) },
  receipts: { key: receiptKey, baseUrl: (cfg.RECEIPT_BASE_URL ?? new URL(cfg.SIWS_URI).origin).replace(/\/+$/, ''), cluster: cfg.RECEIPT_CLUSTER },
  skr: { mint: cfg.SKR_MINT, cluster: cfg.SKR_CLUSTER, premiumMin: cfg.SKR_PREMIUM_MIN },
  pingDb: () => db.execute(sql`select 1`), pingRedis: () => redis.ping(), rpcUpstream: heliusUpstream(cfg),
  auth: {
    db, redis, jwtKey,
    sgtMints: async (a) => (await getSeekerGenesisTokens(rpc, address(a))).map((t) => t.mint),
    domain: cfg.SIWS_DOMAIN, uri: cfg.SIWS_URI,
  },
}, { logger: true, trustProxy });

// last resort only: a promise read after another await gets its handler when it starts (`started` in xray/deep.ts, `search` in resolve/resolve.ts, `crowdP` in discover/filters.ts); log the name, never the error (it may quote request data)
process.on('unhandledRejection', (e) => app.log.error({ errName: (e as Error | null)?.name }, 'unhandled rejection'));
const stop = async () => { await app.close(); await governor.stop(); redis.disconnect(); await pg.end(); };
const shutdown = () => void stop().catch((e: Error | null) => { app.log.error({ errName: e?.name }, 'shutdown failed'); process.exit(1); }); // a failed stop must not leave open connections holding the process
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
await app.listen({ port: cfg.PORT, host: cfg.HOST });
