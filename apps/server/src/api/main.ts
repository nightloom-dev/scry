import { drizzle } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import postgres from 'postgres';
import { loadConfig } from '../config.js';
import { heliusUpstream } from '../rpc/routes.js';
import { runMigrations } from '../db/migrate.js';
import { buildApp } from './app.js';

const cfg = loadConfig();
await runMigrations(cfg.DATABASE_URL);
const pg = postgres(cfg.DATABASE_URL);
const db = drizzle(pg);
const redis = new Redis(cfg.REDIS_URL);
const app = buildApp({ pingDb: () => db.execute(sql`select 1`), pingRedis: () => redis.ping(), rpcUpstream: heliusUpstream(cfg) }, { logger: true });

const stop = async () => { await app.close(); redis.disconnect(); await pg.end(); };
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
await app.listen({ port: cfg.PORT, host: cfg.HOST });
