import { expect, it } from 'vitest'
import { GuardsResponse, XrayWalletResponse } from '@scry/shared'
import drillSetup from '@scry/shared/fixtures/drillSetup.json'
import { isArmed } from '../../features/drill/util/drill'
import { pickFixture } from './fixtures'

it('мок учебной тревоги: running -> triggered -> executed после start', () => {
  pickFixture('drillStart')
  const st = () => (pickFixture('drill', { id: 'd_1' }) as { status: string }).status
  expect([st(), st(), st(), st()]).toEqual(['running', 'triggered', 'executed', 'executed'])
})

it("мок X-Ray кошелька с полями ADR-0024 валиден по схеме контракта", () => {
  const r = XrayWalletResponse.parse(pickFixture("xrayWallet", { address: "x" }))
  expect(r.verdict?.kind).toBe("SHILLER")
  expect(r.pnl30d?.series.length).toBeGreaterThan(1)
})

it('мок guards: взведённый guard drill-токена появляется только после setup, id уникальны', () => {
  const before = GuardsResponse.parse(pickFixture('guards'))
  expect(before.guards.length).toBeGreaterThan(0)
  pickFixture('drillSetup')
  const after = GuardsResponse.parse(pickFixture('guards'))
  expect(after.guards.length).toBe(before.guards.length + 1)
  expect(new Set(after.guards.map((g) => g.id)).size).toBe(after.guards.length)
  expect(isArmed(after.guards, drillSetup.mint)).toBe(true)
})
