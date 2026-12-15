import { DrillResponse, DrillSetupResponse } from '@scry/shared'
import { isDone } from './drill'
import drill from '@scry/shared/fixtures/drill.json'
import drillSetup from '@scry/shared/fixtures/drillSetup.json'
import { describe, expect, it } from 'vitest'

import { ApiClientError } from '../../../lib/api/client'
import { DRILL_LIMIT_SEC, exitSeconds, formatElapsed, limitLeftMs, parseDrillSession, parseTour, SETUP_TIMEOUT_MS, setupPhase, redPhoneNote, shouldAutoStart, shouldRing, shouldStartSetup, TOUR_STALE_MS, tourResult, tourView, type TourFacts } from './judge-tour'

const base: TourFacts = { wallet: true, devnet: true, scanned: false, setup: 'ready', armed: false, start: 'idle', run: 'none' }
const view = (f: Partial<TourFacts>) => tourView({ ...base, ...f })
const done = DrillResponse.parse(drill)
const setup = DrillSetupResponse.parse(drillSetup)

describe('tour steps', () => {
  it('starts on the scan, later steps stay quiet', () => {
    expect(view({})).toMatchObject({ current: 0, action: 'sandbox', states: ['active', 'todo', 'todo', 'todo', 'todo'] })
  })

  it('after the scan: connect, devnet, setup and buy are picked in that order', () => {
    expect(view({ scanned: true, devnet: false, wallet: false }).action).toBe('switch_devnet')
    expect(view({ scanned: true, wallet: false, setup: 'idle' }).action).toBe('connect')
    expect(view({ scanned: true, setup: 'pending' })).toMatchObject({ current: 1, action: 'wait_setup' })
    expect(view({ scanned: true })).toMatchObject({ current: 1, action: 'buy_arm', states: ['done', 'active', 'todo', 'todo', 'todo'] })
  })

  it('a refused setup is flagged early and offers retry plus the Sandbox, never a dead end', () => {
    const early = view({ setup: 'refused' })
    expect(early.current).toBe(0)
    expect(early.states[1]).toBe('failed')
    const v = view({ scanned: true, setup: 'refused' })
    expect(v).toMatchObject({ current: 1, action: 'retry_setup', fallback: 'sandbox' })
    expect(v.states[1]).toBe('failed')
    expect(view({ scanned: true, setup: 'refused', devnet: false }).action).toBe('switch_devnet')
    expect(view({ scanned: true, setup: 'refused', wallet: false }).action).toBe('connect')
  })

  it('armed with the scan done: Start is current and waits for the automatic start; a failed start is retryable', () => {
    expect(view({ scanned: true, armed: true })).toMatchObject({ current: 2, action: 'wait_start', states: ['done', 'done', 'active', 'todo', 'todo'] })
    const failed = view({ scanned: true, armed: true, start: 'error' })
    expect(failed.action).toBe('start')
    expect(failed.states[2]).toBe('failed')
  })

  it('armed before the scan does not skip the scan', () => {
    expect(view({ armed: true }).current).toBe(0)
  })

  it('started drill waits for the call; failure and timeout offer a rerun', () => {
    const running = view({ start: 'started', run: 'running' })
    expect(running).toMatchObject({ current: 3, action: 'wait_call', states: ['done', 'done', 'done', 'active', 'todo'] })
    for (const run of ['failed', 'timeout'] as const) {
      const v = view({ start: 'started', run })
      expect(v.action).toBe('again')
      expect(v.states[3]).toBe('failed')
    }
  })

  it('a confirmed exit completes the tour and points at the result', () => {
    expect(view({ start: 'started', run: 'done' })).toMatchObject({ current: 5, action: 'result', states: ['done', 'done', 'done', 'done', 'done'] })
  })
})

describe('setup phase', () => {
  const p = { hasSession: false, pending: false, error: false, waitedMs: 0 }
  it('maps the mutation and the stored session', () => {
    expect(setupPhase(p)).toBe('idle')
    expect(setupPhase({ ...p, pending: true })).toBe('pending')
    expect(setupPhase({ ...p, error: true })).toBe('refused')
    expect(setupPhase({ ...p, hasSession: true, error: true })).toBe('ready')
  })
  it('a setup that never answers becomes refused', () => {
    expect(setupPhase({ ...p, pending: true, waitedMs: SETUP_TIMEOUT_MS })).toBe('pending')
    expect(setupPhase({ ...p, pending: true, waitedMs: SETUP_TIMEOUT_MS + 1 })).toBe('refused')
  })
})

describe('stored state', () => {
  const session = { wallet: 'W1', at: 1000, setup }
  it('drill session is bound to the wallet and expires', () => {
    const raw = JSON.stringify(session)
    expect(parseDrillSession(raw, 'W1', 2000)?.setup.drillId).toBe(setup.drillId)
    expect(parseDrillSession(raw, 'W2', 2000)).toBeNull()
    expect(parseDrillSession(raw, undefined, 2000)).toBeNull()
    expect(parseDrillSession(raw, 'W1', 1000 + TOUR_STALE_MS + 1)).toBeNull()
    expect(parseDrillSession('{oops', 'W1', 2000)).toBeNull()
    expect(parseDrillSession(JSON.stringify({ ...session, setup: {} }), 'W1', 2000)).toBeNull()
  })
  it('an unfinished tour expires, a finished one keeps its result', () => {
    expect(parseTour(JSON.stringify({ startedAt: 1000 }), 2000)).toEqual({ startedAt: 1000 })
    expect(parseTour(JSON.stringify({ startedAt: 1000 }), 1000 + TOUR_STALE_MS + 1)).toBeNull()
    const fin = { startedAt: 1000, finishedAt: 5000, result: { exitSec: 14, withoutUsd: 62 } }
    expect(parseTour(JSON.stringify(fin), 1000 + 10 * TOUR_STALE_MS)).toEqual(fin)
    expect(parseTour(undefined, 0)).toBeNull()
    expect(parseTour('nope', 0)).toBeNull()
  })
})

describe('result numbers', () => {
  if (!isDone(done)) throw new Error('fixture')
  const fin = done
  it('the exit time exists only when the run was watched live', () => {
    expect(exitSeconds(10_000, 24_400, true)).toBe(14)
    expect(exitSeconds(10_000, 10_100, true)).toBe(1)
    expect(exitSeconds(10_000, 24_400, false)).toBeNull()
    expect(exitSeconds(undefined, 0, true)).toBeNull()
  })
  it('the result carries the recorded pull, the position without Escape Hatch and the exit tx', () => {
    expect(tourResult(fin, 0, 20_000, true)).toEqual({ exitSec: 20, pullSec: 12, withoutUsd: 62, recorded: null, executionTx: fin.executionTx })
    expect(tourResult(fin, 0, 20_000, false).exitSec).toBeNull()
    expect(tourResult({ ...fin, savedPer100Usd: null }, 0, 20_000, true).withoutUsd).toBeNull()
    expect(tourResult({ ...fin, savedPer100Usd: null }, 0, 20_000, true).recorded).toEqual({ key: 'drill.result.recorded', params: { pct: 42 } })
  })
  it('formats the timer as m:ss', () => {
    expect(formatElapsed(0)).toBe('0:00')
    expect(formatElapsed(72_900)).toBe('1:12')
    expect(formatElapsed(-5)).toBe('0:00')
  })
})

describe('rate limit', () => {
  const limited = (sec?: number) => new ApiClientError('rate_limited', 'x', 429, sec)
  it('counts down the server wait and falls back to the 10 minute limit', () => {
    expect(limitLeftMs(limited(120), 30_000)).toBe(90_000)
    expect(limitLeftMs(limited(), 0)).toBe(DRILL_LIMIT_SEC * 1000)
    expect(limitLeftMs(limited(10), 60_000)).toBe(0)
    expect(limitLeftMs(limited(0), 0)).toBe(1000)
  })
  it('other errors are not a limit', () => {
    expect(limitLeftMs(new ApiClientError('drill_unavailable', 'x', 503), 0)).toBeNull()
    expect(limitLeftMs(new Error('x'), 0)).toBeNull()
  })
  const p = { hasSession: false, pending: false, error: true, waitedMs: 0 }
  it('a limited setup stays neutral, offers the Sandbox and hides retry until the wait is over', () => {
    expect(setupPhase({ ...p, limitLeftMs: 5000 })).toBe('limited')
    expect(setupPhase({ ...p, limitLeftMs: 0 })).toBe('limited')
    expect(setupPhase({ ...p, limitLeftMs: null })).toBe('refused')
    const v = view({ scanned: true, setup: 'limited' })
    expect(v).toMatchObject({ current: 1, action: 'sandbox', fallback: null })
    expect(v.states[1]).toBe('active')
    expect(view({ setup: 'limited' }).states[1]).toBe('todo')
  })
})

describe('guards that used to live in the hook', () => {
  const ok = { wallet: true, devnet: true, hasSession: false, busy: false, error: false, finished: false }
  it('background setup starts once per need and never after a failure', () => {
    expect(shouldStartSetup(ok)).toBe(true)
    expect(shouldStartSetup({ ...ok, wallet: false })).toBe(false)
    expect(shouldStartSetup({ ...ok, devnet: false })).toBe(false)
    expect(shouldStartSetup({ ...ok, hasSession: true })).toBe(false)
    expect(shouldStartSetup({ ...ok, busy: true })).toBe(false)
    expect(shouldStartSetup({ ...ok, error: true })).toBe(false)
    expect(shouldStartSetup({ ...ok, finished: true })).toBe(false)
  })
  it('after a reset (no error, nothing running) setup may start again', () => {
    expect(shouldStartSetup({ ...ok, error: false, busy: false })).toBe(true)
  })
  const a = { current: 2, start: 'idle' as const, startElsewhere: false, drillId: 'd1', lastAutoStarted: null as string | null }
  it('Start fires by itself once per drill, only at step 3 and when no Start is running', () => {
    expect(shouldAutoStart(a)).toBe(true)
    expect(shouldAutoStart({ ...a, current: 1 })).toBe(false)
    expect(shouldAutoStart({ ...a, start: 'error' })).toBe(false)
    expect(shouldAutoStart({ ...a, startElsewhere: true })).toBe(false)
    expect(shouldAutoStart({ ...a, drillId: null })).toBe(false)
    expect(shouldAutoStart({ ...a, lastAutoStarted: 'd1' })).toBe(false)
    expect(shouldAutoStart({ ...a, lastAutoStarted: 'd0' })).toBe(true)
  })
  it('the Red Phone rings once per drill, also after a restart', () => {
    expect(shouldRing({ done: true, rangInMemory: false, rangAt: undefined })).toBe(true)
    expect(shouldRing({ done: true, rangInMemory: true, rangAt: undefined })).toBe(false)
    expect(shouldRing({ done: true, rangInMemory: false, rangAt: 1000 })).toBe(false)
    expect(shouldRing({ done: false, rangInMemory: false, rangAt: undefined })).toBe(false)
  })
})

describe('Red Phone note', () => {
  it('stays quiet before the drill is armed and when nothing is missing', () => {
    expect(redPhoneNote(1, ['notifications'])).toBeNull()
    expect(redPhoneNote(3, [])).toBeNull()
  })
  it('notifications denied means no call; other missing permissions only degrade it', () => {
    expect(redPhoneNote(3, ['notifications', 'dnd'])).toBe('off')
    expect(redPhoneNote(2, ['dnd', 'battery'])).toBe('partial')
  })
})

describe('secondary actions on step 1', () => {
  it('connect and devnet are offered under the Sandbox action', () => {
    expect(view({ wallet: false })).toMatchObject({ action: 'sandbox', secondary: 'connect' })
    expect(view({ devnet: false })).toMatchObject({ action: 'sandbox', secondary: 'switch_devnet' })
    expect(view({}).secondary).toBeNull()
  })
})
