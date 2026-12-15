// Pure logic of the Judge Tour: which of the five steps is current, what its one primary action is, and the stored state.
import type { DrillResponse, DrillSetupResponse } from '@scry/shared'

import { ApiClientError } from '../../../lib/api/client'
import { withoutHatchUsd, pullSeconds, recordedNote, type StepState } from './drill'

/** Honest total shown next to the timer. */
export const TOUR_ESTIMATE_MIN = 2
/** A background setup that has not answered by now counts as refused: the tour never spins forever. */
export const SETUP_TIMEOUT_MS = 90_000
/** An unfinished tour or a stored drill setup older than this is dropped. */
export const TOUR_STALE_MS = 60 * 60_000

/** `limited`: the server's one-drill-per-10-minutes limit; retrying cannot work until the wait is over. */
export type SetupPhase = 'idle' | 'pending' | 'ready' | 'refused' | 'limited'
/** The server allows one drill per this many seconds when it sends no Retry-After. */
export const DRILL_LIMIT_SEC = 600
export type StartPhase = 'idle' | 'pending' | 'error' | 'started'
/** `done` only with a confirmed exit transaction (isDone). */
export type RunPhase = 'none' | 'running' | 'done' | 'failed' | 'timeout'

export type TourFacts = {
  wallet: boolean
  devnet: boolean
  /** A token was opened in X-Ray after the tour began. */
  scanned: boolean
  setup: SetupPhase
  /** Escape Hatch is armed on the drill token. */
  armed: boolean
  start: StartPhase
  run: RunPhase
}

export type TourAction =
  | 'sandbox' | 'connect' | 'switch_devnet' | 'retry_setup' | 'wait_setup'
  | 'buy_arm' | 'wait_start' | 'start' | 'wait_call' | 'again' | 'result'

export type TourView = {
  states: [StepState, StepState, StepState, StepState, StepState]
  /** Index of the first step that is not done; 5 when the whole tour is done. */
  current: number
  action: TourAction
  /** Next best path when the drill cannot be set up: keep exploring in the Sandbox. */
  fallback: 'sandbox' | null
  /** Quiet second button under the Sandbox action: what the drill needs before the judge gets to step 2. */
  secondary: 'connect' | 'switch_devnet' | null
}

/** Milliseconds left of a rate limit after `waitedMs`; null when the error is not a rate limit. */
export function limitLeftMs(error: unknown, waitedMs: number): number | null {
  if (!(error instanceof ApiClientError) || (error.status !== 429 && error.code !== 'rate_limited')) return null
  return Math.max(0, Math.max(1, error.retryAfterSec ?? DRILL_LIMIT_SEC) * 1000 - waitedMs)
}

/** Setup phase from the mutation and the stored session; a pending setup that outlives SETUP_TIMEOUT_MS is refused. */
export function setupPhase(p: { hasSession: boolean; pending: boolean; error: boolean; waitedMs: number; limitLeftMs?: number | null }): SetupPhase {
  if (p.hasSession) return 'ready'
  if (p.pending) return p.waitedMs > SETUP_TIMEOUT_MS ? 'refused' : 'pending'
  if (!p.error) return 'idle'
  return p.limitLeftMs != null ? 'limited' : 'refused'
}

/** Whether the background setup should start now. A finished or failed attempt never restarts by itself. */
export const shouldStartSetup = (p: { wallet: boolean; devnet: boolean; hasSession: boolean; busy: boolean; error: boolean; finished: boolean }) =>
  p.wallet && p.devnet && !p.hasSession && !p.busy && !p.error && !p.finished

/** Whether Start fires by itself: step 3 is current, nothing is starting anywhere, and this drill was not auto-started before. */
export const shouldAutoStart = (p: { current: number; start: StartPhase; startElsewhere: boolean; drillId: string | null; lastAutoStarted: string | null }) =>
  p.current === 2 && p.start === 'idle' && !p.startElsewhere && p.drillId !== null && p.drillId !== p.lastAutoStarted

export function tourView(f: TourFacts): TourView {
  const started = f.start === 'started'
  const exited = f.run === 'done'
  const done: [boolean, boolean, boolean, boolean, boolean] = [f.scanned || started, f.armed || started, started, exited, exited]
  const current = done.indexOf(false) === -1 ? 5 : done.indexOf(false)
  const states = done.map((d, i): StepState => (d ? 'done' : i === current ? 'active' : 'todo')) as TourView['states']
  let action: TourAction = 'result'
  let fallback: TourView['fallback'] = null
  let secondary: TourView['secondary'] = null
  if (current === 0) {
    action = 'sandbox'
    secondary = !f.devnet ? 'switch_devnet' : !f.wallet ? 'connect' : null
  } else if (current === 1) {
    action = !f.devnet ? 'switch_devnet' : !f.wallet ? 'connect' : f.setup === 'limited' ? 'sandbox' : f.setup === 'refused' ? 'retry_setup' : f.setup === 'ready' ? 'buy_arm' : 'wait_setup'
    if (f.setup === 'refused' && f.devnet && f.wallet) fallback = 'sandbox'
  } else if (current === 2) action = f.start === 'error' ? 'start' : 'wait_start'
  else if (current === 3) action = f.run === 'failed' || f.run === 'timeout' ? 'again' : 'wait_call'
  // A refused setup is flagged on step 2 even while an earlier step is current, so the judge knows before getting there.
  if (!done[1] && f.devnet && f.wallet && f.setup === 'refused') states[1] = 'failed'
  if (current === 2 && f.start === 'error') states[2] = 'failed'
  if (current === 3 && (f.run === 'failed' || f.run === 'timeout')) states[3] = 'failed'
  return { states, current, action, fallback, secondary }
}

/** `m:ss` for the timer. */
export const formatElapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Persisted tour record: `startedAt` when the judge began, `finishedAt` and the numbers once the result is in. */
export type TourRecord = { startedAt: number; finishedAt?: number; result?: TourResult }
/** `exitSec` is only set when this device saw the drill running before the confirmed exit; `pullSec` is the recorded liquidity pull. */
export type TourResult = { exitSec: number | null; pullSec: number | null; withoutUsd: number | null; recorded: ReturnType<typeof recordedNote>; executionTx: string }

/** Stored drill session: reused by the Judge Tour and the Drill screen so setup is never repeated. */
export type DrillSession = { wallet: string; at: number; setup: DrillSetupResponse; startedAt?: number; rangAt?: number }

export const safeJson = (raw: string | undefined): unknown => {
  try {
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function parseTour(raw: string | undefined, now: number): TourRecord | null {
  const v = safeJson(raw) as TourRecord | null
  if (!v || typeof v.startedAt !== 'number') return null
  return !v.finishedAt && now - v.startedAt > TOUR_STALE_MS ? null : v
}

export function parseDrillSession(raw: string | undefined, wallet: string | undefined, now: number): DrillSession | null {
  const v = safeJson(raw) as DrillSession | null
  if (!v || !wallet || v.wallet !== wallet || typeof v.at !== 'number' || typeof v.setup?.drillId !== 'string') return null
  return now - v.at > TOUR_STALE_MS ? null : v
}

/** What the judge should know about the call at step 4: nothing before the drill is armed, `off` when notifications are denied (no call at all), `partial` when only the extras are missing. */
export const redPhoneNote = (current: number, missing: readonly string[]): 'off' | 'partial' | null =>
  current < 2 || missing.length === 0 ? null : missing.includes('notifications') ? 'off' : 'partial'

/** Whether the local Red Phone call should ring for a finished drill: once per drill, also across app restarts. */
export const shouldRing = (p: { done: boolean; rangInMemory: boolean; rangAt: number | undefined }) => p.done && !p.rangInMemory && p.rangAt === undefined

/** Whole seconds from Start to the confirmed exit as the device saw them; null if the run was not watched live (the time would be a guess). */
export const exitSeconds = (startedAt: number | undefined, now: number, sawRunning: boolean): number | null =>
  startedAt === undefined || !sawRunning ? null : Math.max(1, Math.round((now - startedAt) / 1000))

export const tourResult = (d: DrillResponse & { executionTx: string }, startedAt: number | undefined, now: number, sawRunning: boolean): TourResult => ({
  exitSec: exitSeconds(startedAt, now, sawRunning),
  pullSec: pullSeconds(d),
  withoutUsd: withoutHatchUsd(d),
  recorded: recordedNote(d),
  executionTx: d.executionTx,
})
