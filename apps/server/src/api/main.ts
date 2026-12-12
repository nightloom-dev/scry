import { drizzle } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import { createPrivateKey } from 'node:crypto';
import { getSeekerGenesisTokens } from '@solana-mobile/skr-genesis-token';
import { address, createSolanaRpc } from '@solana/kit';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { loadConfig } from '../config.js';
import { heliusUpstream, heliusUrl } from '../rpc/routes.js';
import { runMigrations } from '../db/migrate.js';
import { buildApp } from './app.js';

const cfg = loadConfig();
await runMigrations(cfg.DATABASE_URL);
const pg = postgres(cfg.DATABASE_URL);
const db = drizzle(pg);
const redis = new Redis(cfg.REDIS_URL);
if (!cfg.JWT_PRIVATE_KEY) throw new Error('invalid config: JWT_PRIVATE_KEY');
const jwtKey = createPrivateKey(cfg.JWT_PRIVATE_KEY.replaceAll('\\n', '\n'));
if (jwtKey.asymmetricKeyType !== 'ed25519') throw new Error('invalid config: JWT_PRIVATE_KEY must be an Ed25519 key');
const rpc = createSolanaRpc(cfg.SOLANA_RPC_URL ?? heliusUrl(cfg, 'mainnet') ?? 'https://api.mainnet-beta.solana.com');
const trustProxy = cfg.TRUST_PROXY === undefined ? false : /^\d+$/.test(cfg.TRUST_PROXY) ? Number(cfg.TRUST_PROXY) : cfg.TRUST_PROXY;
const app = buildApp({
  pingDb: () => db.execute(sql`select 1`), pingRedis: () => redis.ping(), rpcUpstream: heliusUpstream(cfg),
  auth: {
    db, redis, jwtKey,
    sgtMints: async (a) => (await getSeekerGenesisTokens(rpc, address(a))).map((t) => t.mint),
    domain: cfg.SIWS_DOMAIN, uri: cfg.SIWS_URI,
  },
}, { logger: true, trustProxy });

const stop = async () => { await app.close(); redis.disconnect(); await pg.end(); };
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
await app.listen({ port: cfg.PORT, host: cfg.HOST });
