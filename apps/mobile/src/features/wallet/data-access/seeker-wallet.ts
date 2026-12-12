import { SeekerConnect } from '@solana-mobile/seeker-connect-react-native'
import { Platform } from 'react-native'

import { walletIdentity } from '@/features/wallet/data-access/wallet-identity'
import { chooseWalletPath, type WalletPath } from '@/features/wallet/util/wallet-path'

/** Процессное состояние Seeker-пути (ADR-0012): MainActivity и шторка делят один JS-рантайм. */
type State = { path: WalletPath; address: string | undefined }
let state: State = { path: 'mwa', address: undefined }
const listeners = new Set<() => void>()
export const subscribeSeeker = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))
export const getSeekerState = () => state
const set = (p: Partial<State>) => {
  state = { ...state, ...p }
  listeners.forEach((l) => l())
}

let chain: string | undefined
/** configure — один раз на процесс; смена сети — повторный configure и сброс старой авторизации (она на другой chain). */
export async function configureSeeker(next: string) {
  if (chain === next) return
  const changed = chain !== undefined
  await SeekerConnect.configure({ identity: walletIdentity, chain: next })
  chain = next
  if (changed) {
    await SeekerConnect.disconnect()
    set({ address: undefined })
  }
}

let ready: Promise<void> | undefined
/** Детект + configure + restore при старте; вне Seeker ничего не трогает нативку. Ошибки -> остаёмся на MWA. */
export const initSeeker = (initialChain: string) =>
  (ready ??= (async () => {
    const model = (Platform.constants as { Model?: string }).Model
    if (model !== 'Seeker') return
    if (chooseWalletPath(model, await SeekerConnect.walletAvailability()) !== 'seeker') return
    await configureSeeker(initialChain)
    const auth = await SeekerConnect.restore()
    set({ path: 'seeker', address: auth?.accounts[0]?.address })
  })().catch(() => {}))

export const setSeekerAddress = (address: string | undefined) => set({ address })
