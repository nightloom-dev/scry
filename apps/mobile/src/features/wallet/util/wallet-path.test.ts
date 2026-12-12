import { describe, expect, it } from 'vitest'
import { chooseWalletPath } from './wallet-path'

describe('chooseWalletPath', () => {
  it('Seeker с кошельком -> seeker', () => {
    expect(chooseWalletPath('Seeker', 'certified')).toBe('seeker')
    expect(chooseWalletPath('Seeker', 'other')).toBe('seeker')
  })
  it('Seeker без кошелька, эмулятор и прочие модели -> mwa', () => {
    expect(chooseWalletPath('Seeker', 'none')).toBe('mwa')
    expect(chooseWalletPath('sdk_gphone64_x86_64', 'certified')).toBe('mwa')
    expect(chooseWalletPath(undefined, 'certified')).toBe('mwa')
  })
})
