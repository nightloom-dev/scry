import { SeekerConnect } from '@solana-mobile/seeker-connect-react-native'
import { Platform } from 'react-native'

import { walletIdentity } from './wallet-identity'
import { chooseWalletPath, isSeekerModel, type WalletPath } from '../util/wallet-path'

/** Процессное состояние Seeker-пути (ADR-0012): MainActivity и шторка делят один JS-рантайм. */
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
/** configure — один раз на процесс; смена сети — повторный configure и сброс старой авторизации (она на другой chain). */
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

/** Адрес и лимит батча (capabilities) из кэшированной авторизации; кошелёк не запускается. */
export async function syncSeekerAuth(fallbackAddress?: string) {
  const auth = await SeekerConnect.restore().catch(() => null) // сбой restore не должен терять аккаунт после signIn
  set({ address: auth?.accounts[0]?.address ?? fallbackAddress, maxTransactionsPerRequest: auth?.capabilities.maxTransactionsPerRequest })
}

export const clearSeekerAuth = () => set({ address: undefined, maxTransactionsPerRequest: undefined })

let ready: Promise<void> | undefined
/** SDK требует configure раньше любого вызова (иначе NOT_CONFIGURED): модель -> configure -> availability -> restore. Ошибки -> остаёмся на MWA. */
export const initSeeker = (initialChain: string) =>
  (ready ??= (async () => {
    const model = (Platform.constants as { Model?: string }).Model
    if (!isSeekerModel(model)) return
    await configureSeeker(initialChain)
    if (chooseWalletPath(model, await SeekerConnect.walletAvailability()) !== 'seeker') return
    set({ path: 'seeker' })
    await syncSeekerAuth()
  })().catch(() => {}))
