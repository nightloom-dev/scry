import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { walletIdentity } from '@/features/wallet/data-access/wallet-identity'
import { MobileWalletProvider, type BaseClient } from '@wallet-ui/react-native-kit'
import { HeroUINativeProvider } from 'heroui-native/provider'
import { View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { useCallback, useEffect, type PropsWithChildren, type ReactNode } from 'react'

import { startBubbleSync } from '@/features/bubble/data-access/bubble-store'
import { ClusterProvider, useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { createClusterProps } from '@/features/cluster/data-access/create-cluster-props'
import { api, secureTokenStore } from '@/lib/api/secure-store'
import { ensureDevice, ensureInstall } from '@/lib/api/session'
import { getSensitivity } from '@/lib/sensitivity'
import { ScryNative } from '../../../../modules/scry-native'
import packageJson from '../../../../package.json'
import { ShellUiThemeStatusBar } from '@/features/shell/ui/shell-ui-theme-status-bar'

const queryClient = new QueryClient()
const clusterConfig = createClusterProps()

/** `overlay` — шторка: прозрачный фон, без статус-бара (тот же QueryClient/кошелёк/кластер, что у MainActivity). */
export function AppProviders({ children, overlay = false }: { children: ReactNode; overlay?: boolean }) {
  useEffect(startBubbleSync, [])
  // installToken при первом старте (§4.14); офлайн — повторится на следующем запуске.
  // Затем FCM-токен → POST /v1/devices (ensureDevice сам один раз на рантайм).
  useEffect(() => void ensureInstall(api, secureTokenStore, packageJson.version).then(() => ensureDevice(api, ScryNative.push, packageJson.version, getSensitivity())).catch(() => {}), [])
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <HeroUINativeProvider config={{ devInfo: { stylingPrinciples: false } }}>
        <QueryClientProvider client={queryClient}>
          <ClusterProvider store={clusterConfig.store}>
            <AppWalletProviders overlay={overlay}>{children}</AppWalletProviders>
          </ClusterProvider>
        </QueryClientProvider>
      </HeroUINativeProvider>
    </GestureHandlerRootView>
  )
}

function AppWalletProviders({ children, overlay }: PropsWithChildren<{ overlay: boolean }>) {
  const { client, cluster } = useAppCluster()
  // Стабильная фабрика: RPC wallet-ui идёт через клиент кластера (прокси сервера).
  // rpc kit сужен по URL кластера: отличие от BaseClient только requestAirdrop, wallet-ui вызывает лишь getLatestBlockhash.
  const createClient = useCallback(() => client as BaseClient, [client])

  return (
    <MobileWalletProvider cluster={cluster} createClient={createClient} identity={walletIdentity}>
      <View className={overlay ? 'flex-1' : 'flex-1 bg-white dark:bg-black'}>
        {children}
        {overlay ? null : <ShellUiThemeStatusBar />}
      </View>
    </MobileWalletProvider>
  )
}
