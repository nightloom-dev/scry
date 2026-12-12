import { getBase64Decoder, getTransactionEncoder, type Transaction } from '@solana/kit'
import type { SeekerSignInResult } from '@solana-mobile/seeker-connect-react-native'

import type { WalletSignInResult } from '@/lib/api/session'

const b64 = getBase64Decoder()

/** Seeker Connect отдаёт сырые байты; единая поверхность хука — base64-строки (как после fromWalletUi). */
export const seekerSignInToWallet = (r: SeekerSignInResult): WalletSignInResult => ({
  account: { address: r.address, addressBase64: b64.decode(r.publicKey) },
  signature: b64.decode(r.signature),
  signedMessage: b64.decode(r.signedMessage),
})

/** wallet-ui принимает Transaction, Seeker Connect — wire-байты. */
export const encodeTransactions = (txs: readonly Transaction[]) => txs.map((t) => new Uint8Array(getTransactionEncoder().encode(t)))
