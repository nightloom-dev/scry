import { DrillResponse, DrillSetupResponse } from '@scry/shared'
import drill from '@scry/shared/fixtures/drill.json'
import drillSetup from '@scry/shared/fixtures/drillSetup.json'
import drillStart from '@scry/shared/fixtures/drillStart.json'
import { describe, expect, it } from 'vitest'
import { GuardsResponse } from '@scry/shared'
import guardsFx from '@scry/shared/fixtures/guards.json'
import { DRILL_AMOUNT, isArmed, pullSeconds, recordedNote, withoutHatchUsd, alarmPayload, runSteps, isDone, isPollTimeout, POLL_MS, POLL_TIMEOUT_MSG, pollInterval, savedLine } from './drill'

const done = DrillResponse.parse(drill)
const running = DrillResponse.parse(drillStart)
const setup = DrillSetupResponse.parse(drillSetup)

describe('drill: status transitions', () => {
  it('polls until a terminal status', () => {
    expect(pollInterval(undefined)).toBe(POLL_MS)
    expect(pollInterval(running)).toBe(POLL_MS)
    expect(pollInterval({ ...running, status: 'triggered' })).toBe(POLL_MS)
    expect(pollInterval(done)).toBe(false)
    expect(pollInterval({ ...running, status: 'failed' })).toBe(false)
  })

  it('isDone: executed + executionTx', () => {
    expect(isDone(running)).toBe(false)
    expect(isDone({ ...done, executionTx: null })).toBe(false)
    expect(isDone({ ...done, status: 'failed' })).toBe(false)
    expect(isDone(done)).toBe(true)
  })

  it('result: savedPer100Usd, null before it is computed', () => {
    expect(savedLine(done)).toContain('$38')
    expect(savedLine(running)).toBeNull()
  })

  it('call: payload from setup + drill, drill=1, signature and cluster', () => {
    if (!isDone(done)) throw new Error('fixture')
    const p = alarmPayload(setup, done)
    expect(p).toMatchObject({ incidentId: 'inc_1', symbol: 'DRILL', mint: setup.mint, signature: done.executionTx, cluster: 'devnet', drill: '1', status: 'auto_executed', level: '3' })
    expect(p.statusText).toContain('$38')
  })

  it('payload cluster is always devnet, incidentId defaults to drill-<id>', () => {
    if (!isDone(done)) throw new Error('fixture')
    expect(alarmPayload(setup, done).cluster).toBe('devnet')
    expect(alarmPayload(setup, { ...done, incidentId: null }).incidentId).toBe('drill-d_1')
    expect(pollInterval(running, true)).toBe(false)
    // a regular error does not stop polling, a timeout does
    expect(pollInterval(running, isPollTimeout(new Error('500')))).toBe(POLL_MS)
    expect(pollInterval(running, isPollTimeout(new Error(POLL_TIMEOUT_MSG)))).toBe(false)
  })

  it('Drill running steps by status', () => {
    expect(runSteps('running')).toEqual(['active', 'todo', 'todo', 'todo'])
    expect(runSteps('ready')).toEqual(runSteps('running'))
    expect(runSteps('triggered')).toEqual(['done', 'done', 'active', 'todo'])
    expect(runSteps('failed')).toEqual(['done', 'done', 'failed', 'todo'])
  })

  it('Drill amounts stay below the 0.05 SOL drip, default 0.02', () => {
    expect(DRILL_AMOUNT.unit).toBe('SOL')
    expect(Math.max(...DRILL_AMOUNT.presets)).toBeLessThan(0.05)
    expect(DRILL_AMOUNT.presets).toContain(DRILL_AMOUNT.value)
  })

  it('Start is enabled only with an armed guard on the drill token (devnet)', () => {
    const g = GuardsResponse.parse(guardsFx).guards[0]!
    expect(isArmed(undefined, g.mint)).toBe(false)
    expect(isArmed([g], 'other')).toBe(false)
    expect(isArmed([{ ...g, status: 'CANCELLED' }], g.mint)).toBe(false)
    expect(isArmed([{ ...g, cluster: 'mainnet' }], g.mint)).toBe(false)
    expect(isArmed([g], g.mint)).toBe(true)
  })

  it('result: seconds to the pull and the "without Escape Hatch" figure come only from the response', () => {
    expect(pullSeconds(done)).toBe(12)
    expect(pullSeconds({ ...done, timeline: [] })).toBeNull()
    expect(withoutHatchUsd({ ...done, savedPer100Usd: 38 })).toBe(62)
    expect(withoutHatchUsd(running)).toBeNull()
  })
  it('recordedNote: only with no saved figure, from the pull event of the record', () => {
    const pulled = (pct: number) => ({ ...done, savedPer100Usd: null, timeline: [{ t: 12, kind: 'lp_removed', text: { key: 'drill.lp_removed', params: { pct } } }] })
    expect(recordedNote(pulled(100))).toEqual({ key: 'drill.result.recorded_all', params: { pct: 100 } })
    expect(recordedNote(pulled(80))).toEqual({ key: 'drill.result.recorded', params: { pct: 80 } })
    expect(recordedNote(pulled(0))).toBeNull()
    expect(recordedNote({ ...pulled(100), savedPer100Usd: 38 })).toBeNull()
    expect(recordedNote({ ...done, savedPer100Usd: null, timeline: [] })).toBeNull()
  })
})
