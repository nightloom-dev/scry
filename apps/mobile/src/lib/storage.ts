import { createMMKV } from 'react-native-mmkv'

/** Единственный экземпляр MMKV приложения (id `mobile`): кластер, онбординг, пины, квитанции. */
export const appStorage = createMMKV({ id: 'mobile' })
