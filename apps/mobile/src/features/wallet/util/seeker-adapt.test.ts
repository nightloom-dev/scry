import { getBase64Decoder, getTransactionDecoder } from '@solana/kit'
import { describe, expect, it } from 'vitest'
import { encodeTransactions, seekerSignInToWallet } from './seeker-adapt'

describe('seekerSignInToWallet', () => {
  it('байты -> base64-строки в форме WalletSignInResult', () => {
    const r = seekerSignInToWallet({ address: 'Addr', publicKey: new Uint8Array([1, 2]), signature: new Uint8Array([3]), signedMessage: new Uint8Array([4, 5]) })
    expect(r).toEqual({ account: { address: 'Addr', addressBase64: 'AQI=' }, signature: 'Aw==', signedMessage: 'BAU=' })
  })
})

describe('encodeTransactions', () => {
  it('Transaction -> те же wire-байты', () => {
    // 1 подпись (64 нуля) + legacy-сообщение: заголовок 1/0/0, 1 ключ, blockhash, 0 инструкций
    const wire = new Uint8Array([1, ...new Array(64).fill(0), 1, 0, 0, 1, ...new Array(32).fill(7), ...new Array(32).fill(9), 0])
    const [out] = encodeTransactions([getTransactionDecoder().decode(wire)])
    expect(getBase64Decoder().decode(out)).toBe(getBase64Decoder().decode(wire))
  })
})
