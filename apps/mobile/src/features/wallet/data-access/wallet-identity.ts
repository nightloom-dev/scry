import type { AppIdentity } from '@wallet-ui/react-native-kit'

/** Единая identity кошелька: MainActivity и шторка делят authorization-cache wallet-ui (иначе повторный authorize). icon — путь относительно uri. */
export const walletIdentity = { name: 'SCRY', uri: 'https://scry.nightloom.dev', icon: 'favicon.ico' } satisfies AppIdentity
