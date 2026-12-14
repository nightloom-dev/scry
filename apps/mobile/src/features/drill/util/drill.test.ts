import { DrillResponse, DrillSetupResponse } from '@scry/shared'
import drill from '@scry/shared/fixtures/drill.json'
import drillSetup from '@scry/shared/fixtures/drillSetup.json'
import drillStart from '@scry/shared/fixtures/drillStart.json'
import { describe, expect, it } from 'vitest'
import { GuardsResponse } from '@scry/shared'
import guardsFx from '@scry/shared/fixtures/guards.json'
import { DRILL_AMOUNT, isArmed, pullSeconds, withoutHatchUsd, alarmPayload, runSteps, isDone, isPollTimeout, POLL_MS, POLL_TIMEOUT_MSG, pollInterval, savedLine } from './drill'

const done = DrillResponse.parse(drill)
const running = DrillResponse.parse(drillStart)
const setup = DrillSetupResponse.parse(drillSetup)

describe('учебная тревога: переходы по статусам', () => {
  it('опрос идёт, пока нет терминального статуса', () => {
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

  it('итог: savedPer100Usd, null до расчёта', () => {
    expect(savedLine(done)).toContain('$38')
    expect(savedLine(running)).toBeNull()
  })

  it('звонок: payload из setup + drill, drill=1, подпись и кластер', () => {
    if (!isDone(done)) throw new Error('fixture')
    const p = alarmPayload(setup, done)
    expect(p).toMatchObject({ incidentId: 'inc_1', symbol: 'DRILL', mint: setup.mint, signature: done.executionTx, cluster: 'devnet', drill: '1', status: 'auto_executed', level: '3' })
    expect(p.statusText).toContain('$38')
  })

  it('cluster в payload всегда devnet, incidentId по умолчанию drill-<id>', () => {
    if (!isDone(done)) throw new Error('fixture')
    expect(alarmPayload(setup, done).cluster).toBe('devnet')
    expect(alarmPayload(setup, { ...done, incidentId: null }).incidentId).toBe('drill-d_1')
    expect(pollInterval(running, true)).toBe(false)
    // обычная ошибка опрос не останавливает, таймаут — останавливает
    expect(pollInterval(running, isPollTimeout(new Error('500')))).toBe(POLL_MS)
    expect(pollInterval(running, isPollTimeout(new Error(POLL_TIMEOUT_MSG)))).toBe(false)
  })

  it('шаги Drill running по статусу', () => {
    expect(runSteps('running')).toEqual(['active', 'todo', 'todo', 'todo'])
    expect(runSteps('ready')).toEqual(runSteps('running'))
    expect(runSteps('triggered')).toEqual(['done', 'done', 'active', 'todo'])
    expect(runSteps('failed')).toEqual(['done', 'done', 'failed', 'todo'])
  })

  it('суммы Drill ниже дрипа 0.05 SOL, по умолчанию 0.02', () => {
    expect(DRILL_AMOUNT.unit).toBe('SOL')
    expect(Math.max(...DRILL_AMOUNT.presets)).toBeLessThan(0.05)
    expect(DRILL_AMOUNT.presets).toContain(DRILL_AMOUNT.value)
  })

  it('Start открыт только при взведённом guard на токене drill (devnet)', () => {
    const g = GuardsResponse.parse(guardsFx).guards[0]!
    expect(isArmed(undefined, g.mint)).toBe(false)
    expect(isArmed([g], 'other')).toBe(false)
    expect(isArmed([{ ...g, status: 'CANCELLED' }], g.mint)).toBe(false)
    expect(isArmed([{ ...g, cluster: 'mainnet' }], g.mint)).toBe(false)
    expect(isArmed([g], g.mint)).toBe(true)
  })

  it('итог: секунды до выдергивания и «без Escape Hatch» только из ответа', () => {
    expect(pullSeconds(done)).toBe(12)
    expect(pullSeconds({ ...done, timeline: [] })).toBeNull()
    expect(withoutHatchUsd({ ...done, savedPer100Usd: 38 })).toBe(62)
    expect(withoutHatchUsd(running)).toBeNull()
  })
})
