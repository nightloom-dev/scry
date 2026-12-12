import { DrillResponse, DrillSetupResponse } from '@scry/shared'
import drill from '@scry/shared/fixtures/drill.json'
import drillSetup from '@scry/shared/fixtures/drillSetup.json'
import drillStart from '@scry/shared/fixtures/drillStart.json'
import { describe, expect, it } from 'vitest'
import { explorerTxUrl } from '../../incident/util/incident'
import { alarmPayload, isDone, POLL_MS, pollInterval, savedLine } from './drill'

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
    const p = alarmPayload(setup, done, 'devnet')
    expect(p).toMatchObject({ incidentId: 'inc_1', symbol: 'DRILL', mint: setup.mint, signature: done.executionTx, cluster: 'devnet', drill: '1', status: 'auto_executed', level: '3' })
    expect(p.statusText).toContain('$38')
  })

  it('Explorer: devnet с ?cluster=devnet', () => {
    expect(explorerTxUrl(done.executionTx!, 'devnet')).toBe(`https://explorer.solana.com/tx/${done.executionTx}?cluster=devnet`)
  })
})
