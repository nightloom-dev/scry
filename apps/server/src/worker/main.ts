import { drizzle } from 'drizzle-orm/postgres-js';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import postgres from 'postgres';
import { loadConfig, REDIS_OPTIONS } from '../config.js';
import { SWEEP_INTERVAL_MS, fcmTransport, sweepMissed, sweepRepeats } from '../incidents/notifier.js';

// Stub: connects to Postgres and Redis and idles. Detector, keeper etc. come in later tasks.
const cfg = loadConfig();
const log = pino();
const pg = postgres(cfg.DATABASE_URL);
const redis = new Redis(cfg.REDIS_URL, REDIS_OPTIONS);
await pg`select 1`;
await redis.ping();
log.info('worker up');

const db = drizzle(pg);
const send = await fcmTransport(cfg.FCM_SERVICE_ACCOUNT, log);
const sweep = setInterval(() => {
  const now = new Date();
  void sweepMissed(db, now).then(() => sweepRepeats({ db, send, log }, now))
    .catch((e: Error) => log.warn({ errName: e.name }, 'call sweep failed'));
}, SWEEP_INTERVAL_MS);

// open connections keep the process alive
const stop = async () => { clearInterval(sweep); redis.disconnect(); await pg.end(); };
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
