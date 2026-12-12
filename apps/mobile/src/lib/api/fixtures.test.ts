import { expect, it } from 'vitest'
import { pickFixture } from './fixtures'

it('мок учебной тревоги: running -> triggered -> executed после start', () => {
  pickFixture('drillStart')
  const st = () => (pickFixture('drill', { id: 'd_1' }) as { status: string }).status
  expect([st(), st(), st(), st()]).toEqual(['running', 'triggered', 'executed', 'executed'])
})

it('фикстуры SKR проходят схемы контракта', async () => {
  const { routes } = await import('@scry/shared')
  for (const n of ['skrStatus', 'skrTipPrepare'] as const) expect(() => routes[n].response.parse(pickFixture(n))).not.toThrow()
})
