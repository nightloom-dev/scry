import { expect, it } from 'vitest'
import { GuardsResponse, XrayWalletResponse } from '@scry/shared'
import drillSetup from '@scry/shared/fixtures/drillSetup.json'
import { isArmed } from '../../features/drill/util/drill'
import { pickFixture } from './fixtures'

it('drill alert mock: running -> triggered -> executed after start', () => {
  pickFixture('drillStart')
  const st = () => (pickFixture('drill', { id: 'd_1' }) as { status: string }).status
  expect([st(), st(), st(), st()]).toEqual(['running', 'triggered', 'executed', 'executed'])
})

it("wallet X-Ray mock with ADR-0024 fields is valid against the contract schema", () => {
  const r = XrayWalletResponse.parse(pickFixture("xrayWallet", { address: "x" }))
  expect(r.verdict?.kind).toBe("SHILLER")
  expect(r.pnl30d?.series.length).toBeGreaterThan(1)
})

it('guards mock: the armed guard of the drill token appears only after setup, ids are unique', () => {
  const before = GuardsResponse.parse(pickFixture('guards'))
  expect(before.guards.length).toBeGreaterThan(0)
  pickFixture('drillSetup')
  const after = GuardsResponse.parse(pickFixture('guards'))
  expect(after.guards.length).toBe(before.guards.length + 1)
  expect(new Set(after.guards.map((g) => g.id)).size).toBe(after.guards.length)
  expect(isArmed(after.guards, drillSetup.mint)).toBe(true)
})
