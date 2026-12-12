import { IncidentDetail, IncidentsResponse, type Incident } from '@scry/shared'
import { expect, it } from 'vitest'
import { pickFixture } from '../../../lib/api/fixtures'
import { missedCalls } from './history'

const inc = (id: string, call: Incident['call'], createdAt: string) => ({ id, call, createdAt }) as Incident

it('missedCalls: только call=missed, новые сверху', () => {
  const list = [inc('a', 'answered', '2026-01-03T00:00:00Z'), inc('b', 'missed', '2026-01-01T00:00:00Z'), inc('c', 'missed', '2026-01-02T00:00:00Z'), inc('d', null, '2026-01-04T00:00:00Z'), inc('e', 'pending', '2026-01-05T00:00:00Z')]
  expect(missedCalls(list).map((i) => i.id)).toEqual(['c', 'b'])
  expect(missedCalls([])).toEqual([])
})

it('фикстура для AC-25: в моке есть пропущенный звонок, и его деталь тоже missed', () => {
  expect(missedCalls((pickFixture('incidents') as { incidents: Incident[] }).incidents)).toHaveLength(1)
  expect(IncidentDetail.parse(pickFixture('incident', { id: 'inc_2' })).call).toBe('missed')
  IncidentsResponse.parse(pickFixture('incidents'))
  expect((pickFixture('incident', { id: 'inc_1' }) as Incident).call).toBe('answered')
})
