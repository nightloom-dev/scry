import { drizzle } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import { createPrivateKey } from 'node:crypto';
import { getSeekerGenesisTokens } from '@solana-mobile/skr-genesis-token';
import { address, createSolanaRpc } from '@solana/kit';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { loadConfig } from '../config.js';
import { runMigrations } from '../db/migrate.js';
import { buildApp } from './app.js';

const cfg = loadConfig();
await runMigrations(cfg.DATABASE_URL);
const pg = postgres(cfg.DATABASE_URL);
const db = drizzle(pg);
const redis = new Redis(cfg.REDIS_URL);
if (!cfg.JWT_PRIVATE_KEY) throw new Error('invalid config: JWT_PRIVATE_KEY');
const rpc = createSolanaRpc(cfg.SOLANA_RPC_URL);
const app = buildApp({
  pingDb: () => db.execute(sql`select 1`), pingRedis: () => redis.ping(),
  auth: {
    db, redis, jwtKey: createPrivateKey(cfg.JWT_PRIVATE_KEY.replaceAll('\\n', '\n')),
    sgtMints: async (a) => (await getSeekerGenesisTokens(rpc, address(a))).map((t) => t.mint),
    domain: cfg.SIWS_DOMAIN, uri: cfg.SIWS_URI,
  },
}, { logger: true });

const stop = async () => { await app.close(); redis.disconnect(); await pg.end(); };
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
await app.listen({ port: cfg.PORT, host: cfg.HOST });
