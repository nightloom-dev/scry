import { beforeEach, describe, expect, it, vi } from 'vitest'

// Мок только границы: нативный SDK и Platform. Логика initSeeker — настоящая.
const calls: string[] = []
const sdk = vi.hoisted(() => ({
  configure: vi.fn(),
  walletAvailability: vi.fn(),
  restore: vi.fn(),
  disconnect: vi.fn(),
}))
const platform = vi.hoisted(() => ({ constants: { Model: 'Seeker' } }))
vi.mock('@solana-mobile/seeker-connect-react-native', () => ({ SeekerConnect: sdk }))
vi.mock('react-native', () => ({ Platform: platform }))

const load = async () => {
  vi.resetModules()
  return import('./seeker-wallet')
}
const availability = (v: string) => sdk.walletAvailability.mockImplementation(async () => (calls.push('availability'), v))

describe('initSeeker', () => {
  beforeEach(() => {
    calls.length = 0
    platform.constants.Model = 'Seeker'
    sdk.configure.mockReset().mockImplementation(async () => void calls.push('configure'))
    sdk.disconnect.mockReset().mockImplementation(async () => void calls.push('disconnect'))
    sdk.restore.mockReset().mockImplementation(async () => (calls.push('restore'), { accounts: [{ address: 'Addr' }], capabilities: { maxTransactionsPerRequest: 3 } }))
    availability('certified')
  })

  it('не Seeker: ноль вызовов SDK, путь mwa', async () => {
    platform.constants.Model = 'sdk_gphone64'
    const m = await load()
    await m.initSeeker('solana:devnet')
    expect(calls).toEqual([])
    expect(m.getSeekerState().path).toBe('mwa')
  })

  it('Seeker: configure раньше walletAvailability и restore; адрес и лимит батча из авторизации', async () => {
    const m = await load()
    await m.initSeeker('solana:devnet')
    expect(calls).toEqual(['configure', 'availability', 'restore'])
    expect(sdk.configure).toHaveBeenCalledWith(expect.objectContaining({ chain: 'solana:devnet' }))
    expect(m.getSeekerState()).toEqual({ path: 'seeker', address: 'Addr', maxTransactionsPerRequest: 3 })
  })

  it("availability 'none': остаёмся на mwa, restore не зовём", async () => {
    availability('none')
    const m = await load()
    await m.initSeeker('solana:devnet')
    expect(calls).toEqual(['configure', 'availability'])
    expect(m.getSeekerState().path).toBe('mwa')
  })

  it('смена сети: повторный configure и сброс старой авторизации', async () => {
    const m = await load()
    await m.initSeeker('solana:devnet')
    calls.length = 0
    await m.configureSeeker('solana:mainnet')
    expect(calls).toEqual(['configure', 'disconnect'])
    expect(m.getSeekerState().address).toBeUndefined()
  })
})
