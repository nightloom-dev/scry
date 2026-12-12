import { IncidentDetail, IncidentsResponse, type Incident } from '@scry/shared'
import { expect, it } from 'vitest'
import { pickFixture } from '../../../lib/api/fixtures'
import type { StoredReceipt } from '../../receipt/util/receipts'
import { buildEntries, groupByDay } from './history'

const rcpt = (hash: string, issuedAt: string) => ({ hash, payload: { issuedAt } }) as StoredReceipt

it('buildEntries: фильтры и порядок, пропущенный звонок — voicemail', () => {
  const incidents = [inc('a', 'answered', '2026-01-03T10:00:00Z'), inc('b', 'missed', '2026-01-03T12:00:00Z')]
  const receipts = [rcpt('r1', '2026-01-03T11:00:00Z')]
  expect(buildEntries(incidents, receipts, 'all').map((e) => e.id)).toEqual(['b', 'r1', 'a'])
  expect(buildEntries(incidents, receipts, 'incidents').map((e) => e.id)).toEqual(['a'])
  expect(buildEntries(incidents, receipts, 'voicemail').map((e) => e.id)).toEqual(['b'])
  expect(buildEntries(incidents, receipts, 'receipts').map((e) => e.id)).toEqual(['r1'])
})

it('groupByDay: сегодня, вчера, раньше по локальной дате', () => {
  const now = new Date(2026, 0, 10, 15, 0)
  const at = (d: number, h: number) => new Date(2026, 0, d, h).toISOString()
  const entries = buildEntries([inc('a', null, at(10, 9)), inc('b', null, at(10, 1)), inc('c', null, at(9, 23)), inc('d', null, at(3, 12))], [], 'all')
  expect(groupByDay(entries, now).map((g) => [g.day, g.entries.map((e) => e.id)])).toEqual([
    ['today', ['a', 'b']],
    ['yesterday', ['c']],
    ['2026-01-03', ['d']],
  ])
})

const inc = (id: string, call: Incident['call'], createdAt: string) => ({ id, call, createdAt }) as Incident

it('voicemail: только call=missed, новые сверху', () => {
  const list = [inc('a', 'answered', '2026-01-03T00:00:00Z'), inc('b', 'missed', '2026-01-01T00:00:00Z'), inc('c', 'missed', '2026-01-02T00:00:00Z'), inc('d', null, '2026-01-04T00:00:00Z'), inc('e', 'pending', '2026-01-05T00:00:00Z')]
  expect(buildEntries(list, [], 'voicemail').map((e) => e.id)).toEqual(['c', 'b'])
  expect(buildEntries([], [], 'voicemail')).toEqual([])
})

it('фикстура для AC-25: в моке есть пропущенный звонок, и его деталь тоже missed', () => {
  expect(buildEntries((pickFixture('incidents') as { incidents: Incident[] }).incidents, [], 'voicemail')).toHaveLength(1)
  expect(IncidentDetail.parse(pickFixture('incident', { id: 'inc_2' })).call).toBe('missed')
  IncidentsResponse.parse(pickFixture('incidents'))
  expect((pickFixture('incident', { id: 'inc_1' }) as Incident).call).toBe('answered')
})
