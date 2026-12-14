import { expect, it } from 'vitest'
import { XrayWalletResponse } from '@scry/shared'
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
