import { Redis } from 'ioredis';
import { pino } from 'pino';
import postgres from 'postgres';
import { loadConfig } from '../config.js';

// Stub: connects to Postgres and Redis and idles. Detector, keeper etc. come in later tasks.
const cfg = loadConfig();
const log = pino();
const pg = postgres(cfg.DATABASE_URL);
const redis = new Redis(cfg.REDIS_URL);
await pg`select 1`;
await redis.ping();
log.info('worker up');

const timer = setInterval(() => {}, 60_000);
const stop = async () => { clearInterval(timer); redis.disconnect(); await pg.end(); };
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
