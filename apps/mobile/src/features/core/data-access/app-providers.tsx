import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { walletIdentity } from '@/features/wallet/data-access/wallet-identity'
import { MobileWalletProvider, type BaseClient } from '@wallet-ui/react-native-kit'
import { View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { useCallback, useEffect, type PropsWithChildren, type ReactNode } from 'react'

import { startBubbleSync } from '@/features/bubble/data-access/bubble-store'
import { ClusterProvider, useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { createClusterProps } from '@/features/cluster/data-access/create-cluster-props'
import { api, secureTokenStore } from '@/lib/api/secure-store'
import { retryUnlessTimeout } from '@/lib/format'
import { ensureDevice, ensureInstall } from '@/lib/api/session'
import { color } from '@/lib/ui/tokens'
import { getSensitivity } from '@/lib/sensitivity'
import { ScryNative } from '../../../../modules/scry-native'
import packageJson from '../../../../package.json'
import { ShellUiThemeStatusBar } from '@/features/shell/ui/shell-ui-theme-status-bar'

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: retryUnlessTimeout(3) } } })
const clusterConfig = createClusterProps()

/** `overlay` is the sheet: transparent background, no status bar (same QueryClient/wallet/cluster as MainActivity). */
export function AppProviders({ children, overlay = false }: { children: ReactNode; overlay?: boolean }) {
  useEffect(startBubbleSync, [])
  // installToken on first launch; offline, it is retried on the next launch.
  // Then the FCM token -> POST /v1/devices (ensureDevice runs once per runtime on its own).
  useEffect(() => void ensureInstall(api, secureTokenStore, packageJson.version).then(() => ensureDevice(api, ScryNative.push, packageJson.version, getSensitivity())).catch(() => {}), [])
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <ClusterProvider store={clusterConfig.store}>
          <AppWalletProviders overlay={overlay}>{children}</AppWalletProviders>
        </ClusterProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  )
}

function AppWalletProviders({ children, overlay }: PropsWithChildren<{ overlay: boolean }>) {
  const { client, cluster } = useAppCluster()
  // Stable factory: wallet-ui RPC goes through the cluster client (server proxy).
  // The kit rpc is narrowed by cluster URL: it differs from BaseClient only in requestAirdrop, and wallet-ui calls only getLatestBlockhash.
  const createClient = useCallback(() => client as BaseClient, [client])

  return (
    <MobileWalletProvider cluster={cluster} createClient={createClient} identity={walletIdentity}>
      <View style={{ backgroundColor: overlay ? undefined : color.bg000, flex: 1 }}>
        {children}
        {overlay ? null : <ShellUiThemeStatusBar />}
      </View>
    </MobileWalletProvider>
  )
}
