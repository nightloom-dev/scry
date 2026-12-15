import { beforeEach, describe, expect, it, vi } from 'vitest'

// Mocks only the boundary: the native SDK and Platform. The initSeeker logic is real.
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

  it('not Seeker: zero SDK calls, mwa path', async () => {
    platform.constants.Model = 'sdk_gphone64'
    const m = await load()
    await m.initSeeker('solana:devnet')
    expect(calls).toEqual([])
    expect(m.getSeekerState().path).toBe('mwa')
  })

  it('Seeker: configure before walletAvailability and restore; address and batch limit from the authorization', async () => {
    const m = await load()
    await m.initSeeker('solana:devnet')
    expect(calls).toEqual(['configure', 'availability', 'restore'])
    expect(sdk.configure).toHaveBeenCalledWith(expect.objectContaining({ chain: 'solana:devnet' }))
    expect(m.getSeekerState()).toEqual({ path: 'seeker', address: 'Addr', maxTransactionsPerRequest: 3 })
  })

  it("availability 'none': stay on mwa, do not call restore", async () => {
    availability('none')
    const m = await load()
    await m.initSeeker('solana:devnet')
    expect(calls).toEqual(['configure', 'availability'])
    expect(m.getSeekerState().path).toBe('mwa')
  })

  it('network change: reconfigure and drop the old authorization', async () => {
    const m = await load()
    await m.initSeeker('solana:devnet')
    calls.length = 0
    await m.configureSeeker('solana:mainnet')
    expect(calls).toEqual(['configure', 'disconnect'])
    expect(m.getSeekerState().address).toBeUndefined()
  })
})
