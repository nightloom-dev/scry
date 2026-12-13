import type { KeyPairSigner } from '@solana/kit';
import type { Cluster } from '@scry/shared';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { Redis } from 'ioredis';
import type { CgClient } from '../cg/client.js';
import { Detector, type DetectorDeps } from '../detector/detector.js';
import { Metrics } from '../detector/metrics.js';
import type { Idl } from '../guard/ix.js';
import { createKeeper } from '../keeper/keeper.js';
import { withRetry } from '../keeper/retry.js';
import { refreshSaved } from '../keeper/saved.js';
import { KEEPER_SENT_SWEEP_MS, sweepSent } from '../keeper/sweep.js';
import { CONFIRM_INTERVAL_MS, confirmFlags } from '../radar/confirm.js';
import type { Rpc } from '../rpc/client.js';
import { HEARTBEAT_INTERVAL_MS, writeHeartbeat } from './heartbeat.js';

export const SAVED_INTERVAL_MS = 60_000;

/** A periodic job that never throws out of its timer: a failure is a log line with the error name only. */
export const makeGuarded = (log: { warn(o: object, msg: string): void }) => (name: string, fn: () => Promise<unknown>) => () => void fn().catch((e: Error) => log.warn({ errName: e.name }, `${name} failed`));

export type WorkerDeps = {
  db: PostgresJsDatabase; redis: Pick<Redis, 'set'>; cg: CgClient; rpc: (c: Cluster) => Rpc; idl: Idl; programId?: string;
  /** Null = no keeper key: the detector runs and every auto-exit answers manual. */
  signer: KeyPairSigner | null;
  log: { warn(o: object, msg: string): void };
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
  let sweeping = false; // a tick is skipped while the previous pass runs (a pass can outlast the interval)
  const jobs = {
    heartbeat: guarded('heartbeat', () => writeHeartbeat(d.redis)),
    saved: guarded('saved estimate', () => refreshSaved({ db: d.db, rpc: d.rpc, cg: d.cg, idl: d.idl })),
    sentSweep: guarded('sent execution sweep', async () => {
      if (sweeping) return;
      sweeping = true;
      try { await sweepSent({ db: d.db, autoExit: keeper.autoExit, reconcile: keeper.reconcile, send: d.send, now: d.now ? () => new Date(d.now!()) : undefined, log: d.log }); } finally { sweeping = false; }
    }),
    flags: guarded('flag confirmation', () => confirmFlags({ db: d.db, cg: d.cg, log: d.log })),
  };
  const stopJobs = (): void => { for (const t of timers) clearInterval(t); timers = []; };
  const startJobs = (): void => {
    stopJobs();
    timers = [setInterval(jobs.heartbeat, HEARTBEAT_INTERVAL_MS), setInterval(jobs.saved, SAVED_INTERVAL_MS), setInterval(jobs.flags, CONFIRM_INTERVAL_MS), setInterval(jobs.sentSweep, KEEPER_SENT_SWEEP_MS)];
    jobs.heartbeat();
  };
  return { detector, metrics, jobs, startJobs, stopJobs };
}
