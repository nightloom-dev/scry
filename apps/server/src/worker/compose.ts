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
import { CONFIRM_INTERVAL_MS, confirmFlags } from '../radar/confirm.js';
import type { Rpc } from '../rpc/client.js';
import { HEARTBEAT_INTERVAL_MS, writeHeartbeat } from './heartbeat.js';

export const SAVED_INTERVAL_MS = 60_000;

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
  const detector = new Detector({ db: d.db, send: d.send, autoExit: withRetry(keeper.autoExit, d.keeperRetry), metrics, now: d.now, timer: d.timer, log: d.log });
  let timers: NodeJS.Timeout[] = [];
  const guarded = (name: string, fn: () => Promise<unknown>) => () => void fn().catch((e: Error) => d.log.warn({ errName: e.name }, `${name} failed`));
  const jobs = {
    heartbeat: guarded('heartbeat', () => writeHeartbeat(d.redis)),
    saved: guarded('saved estimate', () => refreshSaved({ db: d.db, rpc: d.rpc, cg: d.cg, idl: d.idl })),
    flags: guarded('flag confirmation', () => confirmFlags({ db: d.db, cg: d.cg, log: d.log })),
  };
  const stopJobs = (): void => { for (const t of timers) clearInterval(t); timers = []; };
  const startJobs = (): void => {
    stopJobs();
    timers = [setInterval(jobs.heartbeat, HEARTBEAT_INTERVAL_MS), setInterval(jobs.saved, SAVED_INTERVAL_MS), setInterval(jobs.flags, CONFIRM_INTERVAL_MS)];
    jobs.heartbeat();
  };
  return { detector, metrics, jobs, startJobs, stopJobs };
}
