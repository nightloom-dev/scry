import type { AppIdentity } from '@wallet-ui/react-native-kit'

/** Single wallet identity: MainActivity and the sheet share the wallet-ui authorization cache (otherwise authorize runs again). icon is a path relative to uri. */
export const walletIdentity = { name: 'SCRY', uri: 'https://scry.nightloom-dev.com', icon: 'favicon.ico' } satisfies AppIdentity
