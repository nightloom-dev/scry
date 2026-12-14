import type { KeyPairSigner } from '@solana/kit';
import type { Cluster } from '@scry/shared';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { Redis } from 'ioredis';
import type { CgClient } from '../cg/client.js';
import { Detector, type DetectorDeps } from '../detector/detector.js';
import { Metrics } from '../detector/metrics.js';
import type { Idl } from '../guard/ix.js';
import { DRILL_JOB_MS } from '../drill/config.js';
import { createDrillJob, type DrillJobDeps } from '../drill/job.js';
import { createKeeper } from '../keeper/keeper.js';
import { withRetry } from '../keeper/retry.js';
import { refreshSaved } from '../keeper/saved.js';
import { KEEPER_SENT_SWEEP_MS, sweepSent } from '../keeper/sweep.js';
import { CONFIRM_INTERVAL_MS, confirmFlags } from '../radar/confirm.js';
import type { Rpc } from '../rpc/client.js';
import { HEARTBEAT_INTERVAL_MS, writeHeartbeat } from './heartbeat.js';
import { createRwaJob } from './rwa-job.js';

export const SAVED_INTERVAL_MS = 60_000;

/** A periodic job that never throws out of its timer: a failure is a log line with the error name only. */
/** Adapter for the RWA job's logger: methods are called on `log` (a pino logger loses `this` when a method is detached), `info` falls back to `warn`. */
export const rwaLog = (log: { warn(o: object, m: string): void; info?(o: object, m: string): void }) => ({
  info: (o: object, m: string) => (log.info ? log.info(o, m) : log.warn(o, m)),
  warn: (o: object, m: string) => log.warn(o, m),
});

export const makeGuarded = (log: { warn(o: object, msg: string): void }) => (name: string, fn: () => Promise<unknown>) => () => void fn().catch((e: Error | null) => log.warn({ errName: e?.name }, `${name} failed`));

export type WorkerDeps = {
  db: PostgresJsDatabase; redis: Pick<Redis, 'set'>; cg: CgClient; rpc: (c: Cluster) => Rpc; idl: Idl; programId?: string;
  /** Null = no keeper key: the detector runs and every auto-exit answers manual. */
  signer: KeyPairSigner | null;
  log: { warn(o: object, msg: string): void; info?(o: object, msg: string): void };
  /** RWA allow-list refresh (scry-0ow.54): needs Redis `get` for its cursor. Absent = the job does not start. */
  rwa?: { redis: Pick<Redis, 'get' | 'set'>; timer?: NonNullable<Parameters<typeof createRwaJob>[0]['timer']> };
  /** Rug Drill (scry-0ow.39): the chain implementation and the usable packs. Absent = the drill jobs do not start and the "drill is up" marker is never written. */
  drill?: Pick<DrillJobDeps, 'chain' | 'packs' | 'upKey' | 'reread'> & { /** PoolFeed.holds: the feed has read the pool of this object. Absent = not checked. */ feedHolds?: (object: string) => boolean } & { log?: DrillJobDeps['log'] };
} & Pick<DetectorDeps, 'send' | 'now' | 'timer'> & { metrics?: Metrics; keeperRetry?: Parameters<typeof withRetry>[1] };

/**
 * The detector with the keeper behind it, and the periodic jobs that belong to them. The caller (worker/main.ts) runs
 * `startJobs` when this process leads and `stopJobs` when it loses the lock: the heartbeat means "a detector is running".
 */
export function composeWorker(d: WorkerDeps) {
  const metrics = d.metrics ?? new Metrics();
  const keeper = createKeeper({ db: d.db, rpc: d.rpc, idl: d.idl, programId: d.programId, signer: d.signer, cg: d.cg, log: d.log, onMetric: (n, v) => metrics.observe(n, v) });
  const autoExit = withRetry(keeper.autoExit, d.keeperRetry);
  const detector = new Detector({ db: d.db, send: d.send, autoExit, metrics, now: d.now, timer: d.timer, log: d.log });
  let timers: NodeJS.Timeout[] = [];
  const guarded = makeGuarded(d.log);
  let gen = 0; // bumped by stopJobs: a pass started under an older number is a pass of a lost leadership
  let sweeping = false; // a tick is skipped while the previous pass runs (a pass can outlast the interval)
  const drillPass = d.drill && createDrillJob({
    db: d.db, redis: d.redis, chain: d.drill.chain, packs: d.drill.packs, upKey: d.drill.upKey, reread: d.drill.reread,
    setInsider: (o, m) => detector.setInsiderData(o, m), tracked: (o) => detector.objects().includes(o) && (d.drill!.feedHolds?.(o) ?? true),
    log: d.drill.log ?? { warn: (o, m) => d.log.warn(o, m), error: (o, m) => d.log.warn(o, m) }, now: d.now ? () => new Date(d.now!()) : undefined,
  });
  const rwaJob = d.rwa && createRwaJob({ db: d.db, redis: d.rwa.redis, ...(d.rwa.timer ? { timer: d.rwa.timer } : {}), cg: d.cg, log: rwaLog(d.log) });
  const jobs = {
    rwaBegin: rwaJob && guarded('rwa allow-list', rwaJob.begin),
    heartbeat: guarded('heartbeat', () => writeHeartbeat(d.redis)),
    saved: guarded('saved estimate', () => refreshSaved({ db: d.db, rpc: d.rpc, cg: d.cg, idl: d.idl })),
    sentSweep: guarded('sent execution sweep', async () => {
      if (sweeping) return;
      sweeping = true;
      const mine = gen;
      try { await sweepSent({ stop: () => mine !== gen, db: d.db, autoExit: keeper.autoExit, reconcile: keeper.reconcile, send: d.send, now: d.now ? () => new Date(d.now!()) : undefined, log: d.log }); } finally { sweeping = false; }
    }),
    flags: guarded('flag confirmation', () => confirmFlags({ db: d.db, cg: d.cg, log: d.log })),
    drill: drillPass && guarded('drill', drillPass),
  };
  const stopJobs = (): void => { gen++; rwaJob?.stop(); for (const t of timers) clearInterval(t); timers = []; };
  const startJobs = (): void => {
    stopJobs();
    timers = [setInterval(jobs.heartbeat, HEARTBEAT_INTERVAL_MS), setInterval(jobs.saved, SAVED_INTERVAL_MS), setInterval(jobs.flags, CONFIRM_INTERVAL_MS), setInterval(jobs.sentSweep, KEEPER_SENT_SWEEP_MS), ...(jobs.drill ? [setInterval(jobs.drill, DRILL_JOB_MS)] : [])];
    jobs.heartbeat();
    jobs.drill?.();
    jobs.rwaBegin?.();
  };
  return { detector, metrics, jobs, drillPass, startJobs, stopJobs };
}
