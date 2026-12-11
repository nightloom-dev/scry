import { getAddMemoInstruction } from '@solana-program/memo'
import {
  appendTransactionMessageInstruction,
  assertIsTransactionMessageWithSingleSendingSigner,
  createTransactionMessage,
  getBase58Decoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signAndSendTransactionMessageWithSigners,
} from '@solana/kit'
import { MobileWalletProvider, useMobileWallet } from '@wallet-ui/react-native-kit'
import { useEffect, useState } from 'react'
import { AppRegistry, Button, Text, View } from 'react-native'

import { createSolanaClient } from '../../src/features/cluster/data-access/create-solana-client'

import { ScryNative, type LaunchPayload } from './index'

// S8/S1: заглушка шторки; настоящая — scry-0ow.10. TEMP S1 (убрать в scry-0ow.10/0ow.11): кнопки
// Connect/Sign и MobileWalletProvider — только для спайка MWA из OverlayActivity.
const cluster = { id: 'solana:devnet', url: 'https://api.devnet.solana.com' } as never
const identity = { name: 'SCRY', uri: 'https://scry.nightloom.dev' }

function SpikeS1() {
  const wallet = useMobileWallet()
  const [out, setOut] = useState('')
  const run = (name: string, fn: () => Promise<string>) => async () => {
    setOut(`${name}: ...`)
    try {
      setOut(`${name}: ok ${await fn()}`)
    } catch (e) {
      setOut(`${name}: ERR ${(e as Error).name} ${(e as Error).message}`)
    }
  }
  const connect = run('connect', async () => (await wallet.connect()).address)
  const sign = run('sign', async () => {
    const { rpc } = createSolanaClient(cluster)
    const { context, value } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
    if (!wallet.account) throw new Error('no account')
    const signer = wallet.getTransactionSigner(wallet.account.address, context.slot)
    const msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(signer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(value, m),
      (m) => appendTransactionMessageInstruction(getAddMemoInstruction({ memo: 'scry s1' }), m),
    )
    assertIsTransactionMessageWithSingleSendingSigner(msg)
    return getBase58Decoder().decode(await signAndSendTransactionMessageWithSigners(msg))
  })
  return (
    <>
      <Text style={{ color: '#000' }}>{wallet.account ? `acc ${wallet.account.address.slice(0, 6)}` : 'no account'}</Text>
      <Button title="S1 Connect" onPress={connect} />
      <Button title="S1 Sign" onPress={sign} />
      <Text style={{ color: '#000' }}>{out}</Text>
    </>
  )
}

function ScryOverlay() {
  const [p, setP] = useState<LaunchPayload | null>(null)
  useEffect(() => {
    const sub = ScryNative.addLaunchListener(setP)
    ScryNative.getLaunchPayload().then(setP)
    return () => sub.remove()
  }, [])
  return (
    <MobileWalletProvider cluster={cluster} identity={identity}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: '#fff', padding: 24, minHeight: 240 }}>
          <Text style={{ color: '#000' }}>{p ? `${p.source}: ${p.text ?? ''}` : '...'}</Text>
          <SpikeS1 />
          <Button title="Закрыть" onPress={() => ScryNative.finishOverlay()} />
        </View>
      </View>
    </MobileWalletProvider>
  )
}

AppRegistry.registerComponent('ScryOverlay', () => ScryOverlay)
