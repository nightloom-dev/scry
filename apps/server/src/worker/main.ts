import { drizzle } from 'drizzle-orm/postgres-js';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import postgres from 'postgres';
import { WebSocket as CgSocket } from 'ws';
import { CG_TIMEOUT_MS, CgClient, CreditGovernor } from '../cg/client.js';
import { loadConfig, REDIS_OPTIONS } from '../config.js';
import { INSIDER_SET_MS, POLL_MS, WATCH_REREAD_MS } from '../detector/detector.config.js';
import { SWEEP_INTERVAL_MS, fcmTransport, sweepMissed, sweepRepeats } from '../incidents/notifier.js';
import { StatsStream } from '../live/stats-stream.js';
import { loadIdl } from '../guard/ix.js';
import { devnetDrillChain } from '../drill/chain-devnet.js';
import { loadDrillPacks, packsDir } from '../drill/packs.js';
import { loadKeeperSigner } from '../keeper/keeper.js';
import { clusterWsUrl, createClusterRpc } from '../rpc/client.js';
import { composeWorker, makeGuarded } from './compose.js';
import { createAttribution, createPricePoller, insiderTargets, loadInsiderSets, refreshInsiderSet } from './cgjobs.js';
import { Seen } from './seen.js';
import { leaderLock } from './leader.js';
import { PoolFeed } from './pool-feed.js';
import { StreamHub, type WsLike } from './stream-hub.js';
import { loadWatches } from './watchlist.js';
import { errName } from '../api/log.js';

const cfg = loadConfig();
const log = pino();
const pg = postgres(cfg.DATABASE_URL);
const redis = new Redis(cfg.REDIS_URL, REDIS_OPTIONS);
await pg`select 1`;
await redis.ping();
log.info('worker up');

const db = drizzle(pg);
const send = await fcmTransport(cfg.FCM_SERVICE_ACCOUNT, log);
const governor = new CreditGovernor(cfg.CG_DAILY_CREDIT_BUDGET, Date.now, { redis }); // one daily counter for api and worker (Redis)
await governor.start();
const cg = new CgClient({ apiKey: cfg.COINGECKO_API_KEY, cache: redis, governor, log: (m, e) => log.warn({ errName: errName(e) }, m) });
const rpc = createClusterRpc(cfg);
// The keeper key is read once, from the file KEEPER_KEYPAIR names. Without it (or if the file is unreadable) the detector runs and every auto-exit alarm is manual.
const signer = await loadKeeperSigner(cfg.KEEPER_KEYPAIR).catch(() => { log.error('KEEPER_KEYPAIR file is unreadable: auto-exit is off'); return null; });
if (!signer) log.warn('no keeper key: every auto-exit answers manual');
// Rug Drill: the packs are read here; the chain is built only when DRILL_AUTHORITY_KEYPAIR names a key file (devnet only, the factory refuses a non-devnet RPC).
// Without a chain the drill jobs do not start and the "drill is up" marker is never written, so POST /v1/drill/setup answers 503.
const drillPacks = loadDrillPacks(packsDir(cfg.DRILL_PACKS_DIR), { allowSynthetic: cfg.DRILL_ALLOW_SYNTHETIC === '1', log });
// A set but unusable DRILL_AUTHORITY_KEYPAIR is a startup error (names the variable, never the file content or path).
const drillChain = cfg.DRILL_AUTHORITY_KEYPAIR
  ? await devnetDrillChain(cfg, rpc('devnet'), log).catch((e: Error) => { throw new Error(`DRILL_AUTHORITY_KEYPAIR: ${e.message}`); })
  : null;
if (!drillChain) log.warn('no DRILL_AUTHORITY_KEYPAIR: the drill is off');
log.info({ drillPacks: drillPacks.map((p) => p.slug) }, 'drill packs');
const { detector, startJobs, stopJobs } = composeWorker({ db, redis, cg, rpc, idl: loadIdl(), programId: cfg.SCRY_GUARD_PROGRAM_ID, signer, send, log, rwa: { redis },
  drill: drillChain ? { chain: drillChain, packs: drillPacks, reread, feedHolds: (o) => feed.holds(o), log } : undefined });
let solUsd: number | undefined;
const hub = new StreamHub({ url: (c) => clusterWsUrl(cfg, c), factory: (u) => new WebSocket(u) as unknown as WsLike, onNotify: (...a) => feed.onNotify(...a), onOpen: (c) => feed.onReopen(c) });
const seen = new Seen(); // transaction signatures ingested by either source
const feed = new PoolFeed({ detector, hub, rpc, solUsd: () => solUsd, attribute: createAttribution(cg, detector, seen, Date.now, log), seen, log });

// Everything below runs only on the leader (detector, stream hub, jobs and the existing call sweeps).
let timers: NodeJS.Timeout[] = [];
// One CoinGecko connection for the open cards' pool stats; exists only while this process leads.
let stats: StatsStream | undefined;
const guarded = makeGuarded(log);

async function reread(): Promise<void> {
  const rows = await loadWatches(db);
  detector.setWatches(rows);
  await feed.sync(rows);
}
const mainnetMints = (modes: string[]) => [...new Set(detector.objects().filter((o) => o.startsWith('mainnet:')).flatMap((o) => detector.watchesOf(o)).filter((w) => modes.includes(w.mode)).map((w) => w.mint))];
const refused = new Map<string, number>();
const poller = createPricePoller({
  cg, detector, mints: () => mainnetMints(['call_only', 'pin']),
  needSol: () => detector.objects().some((o) => o.startsWith('mainnet:') && detector.watchesOf(o).some((w) => w.mode === 'auto')),
});

async function lead(): Promise<void> {
  log.info('leader: starting detector');
  await reread();
  await loadInsiderSets(db, detector, insiderTargets(detector).map((t) => t.mint));
  const insiders = async () => {
    for (const t of insiderTargets(detector)) await refreshInsiderSet({ cg, db, detector, mint: t.mint, pool: t.pool, refused, log });
  };
  const poll = async () => { solUsd = (await poller()) ?? solUsd; };
  timers = [
    setInterval(guarded('watch reread', reread), WATCH_REREAD_MS),
    setInterval(guarded('insider set', insiders), INSIDER_SET_MS),
    setInterval(guarded('price poll', poll), POLL_MS),
    setInterval(guarded('call sweep', async () => { const now = new Date(); await sweepMissed(db, now); await sweepRepeats({ db, send, log }, now); }), SWEEP_INTERVAL_MS),
  ];
  startJobs();
  stats = new StatsStream({ redis, governor, apiKey: cfg.COINGECKO_API_KEY, log, factory: (url, headers) => new CgSocket(url, { headers }) as unknown as WsLike });
  stats.start();
  guarded('insider set', insiders)();
  guarded('price poll', poll)();
}
function lose(): void {
  log.info('leader: stopping detector');
  for (const t of timers) clearInterval(t);
  timers = [];
  stopJobs();
  stats?.stop();
  stats = undefined;
  feed.stop();
  hub.stop();
}

const leader = leaderLock(redis, { onLead: lead, onLose: lose });
await leader.start();

// open connections keep the process alive
// Shutdown order: leader.stop() stops the jobs; drain waits for in-flight CoinGecko calls (they charge per attempt); only then the last push.
const stop = async () => { await leader.stop(); await cg.drain(5 * CG_TIMEOUT_MS); await governor.stop(); redis.disconnect(); await pg.end(); };
process.on('unhandledRejection', (e) => log.error({ errName: errName(e) }, 'unhandled rejection')); // last resort only
const shutdown = () => void stop().catch((e: Error | null) => { log.error({ errName: e?.name }, 'shutdown failed'); process.exit(1); }); // a failed stop must not leave open connections holding the process
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
