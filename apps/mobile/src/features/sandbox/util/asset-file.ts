export type AssetDescriptor = { name: string; type: string; hash: string | null; uri: string }
export type Downloadable = { downloadAsync(): Promise<{ localUri: string | null }> }

/**
 * file:// в кэше приложения для ассета из require(). Sharing.shareAsync принимает только file://
 * (expo-sharing SharingModule.getLocalFileFoUrl) внутри cache-path FileProvider (res/xml/sharing_provider_paths.xml).
 *
 * В release `Asset.fromModule` отдаёт ассет APK как «скачанный»: localUri = имя drawable без схемы
 * (expo-asset Asset.js, ветка `!uri.includes(':')`), а `downloadAsync()` на нём — no-op (`this.downloaded`).
 * Поэтому берём свежий `Asset` по тому же дескриптору: его downloadAsync идёт в нативный ExpoAsset
 * (AssetModule.kt: `openAssetResourceStream`) и копирует ресурс в cacheDir. В dev (http от Metro) путь тот же.
 */
export async function assetCacheFileUri(
  src: AssetDescriptor,
  make: (d: AssetDescriptor) => Downloadable,
): Promise<string> {
  const { localUri } = await make({ name: src.name, type: src.type, hash: src.hash, uri: src.uri }).downloadAsync()
  if (!localUri?.startsWith('file://')) throw new Error(`asset copy is not a file:// uri: ${localUri}`)
  return localUri
}
