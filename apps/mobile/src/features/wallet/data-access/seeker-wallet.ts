import { SeekerConnect } from '@solana-mobile/seeker-connect-react-native'
import { Platform } from 'react-native'

import { walletIdentity } from './wallet-identity'
import { chooseWalletPath, isSeekerModel, type WalletPath } from '../util/wallet-path'

/** Process-wide state of the Seeker path (ADR-0012): MainActivity and the sheet share one JS runtime. */
type State = { path: WalletPath; address: string | undefined; maxTransactionsPerRequest: number | undefined }
let state: State = { path: 'mwa', address: undefined, maxTransactionsPerRequest: undefined }
const listeners = new Set<() => void>()
export const subscribeSeeker = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))
export const getSeekerState = () => state
const set = (p: Partial<State>) => {
  state = { ...state, ...p }
  listeners.forEach((l) => l())
}

let chain: string | undefined
/** configure runs once per process; a network change reconfigures and drops the old authorization (it is for another chain). */
export async function configureSeeker(next: string) {
  if (chain === next) return
  const changed = chain !== undefined
  await SeekerConnect.configure({ identity: walletIdentity, chain: next })
  chain = next
  if (changed) {
    await SeekerConnect.disconnect()
    clearSeekerAuth()
  }
}

/** Address and batch limit (capabilities) from the cached authorization; the wallet is not launched. */
export async function syncSeekerAuth(fallbackAddress?: string) {
  const auth = await SeekerConnect.restore().catch(() => null) // a restore failure must not lose the account after signIn
  set({ address: auth?.accounts[0]?.address ?? fallbackAddress, maxTransactionsPerRequest: auth?.capabilities.maxTransactionsPerRequest })
}

export const clearSeekerAuth = () => set({ address: undefined, maxTransactionsPerRequest: undefined })

let ready: Promise<void> | undefined
/** The SDK requires configure before any call (else NOT_CONFIGURED): model -> configure -> availability -> restore. Errors -> stay on MWA. */
export const initSeeker = (initialChain: string) =>
  (ready ??= (async () => {
    const model = (Platform.constants as { Model?: string }).Model
    if (!isSeekerModel(model)) return
    await configureSeeker(initialChain)
    if (chooseWalletPath(model, await SeekerConnect.walletAvailability()) !== 'seeker') return
    set({ path: 'seeker' })
    await syncSeekerAuth()
  })().catch(() => {}))
