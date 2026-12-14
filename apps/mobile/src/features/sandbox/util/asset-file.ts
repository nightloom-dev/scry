import { Asset } from 'expo-asset'

/**
 * A file:// URI in the app cache for an asset from require(). ScryNative.shareImage accepts only file:// inside cacheDir (ShareImage.resolve).
 *
 * In release, `Asset.fromModule` returns an APK asset as already "downloaded": localUri is the drawable name with no scheme
 * (expo-asset Asset.js, the `!uri.includes(':')` branch), and `downloadAsync()` on it is a no-op (`this.downloaded`).
 * So build a fresh `Asset` from the same fields: its downloadAsync goes to the native ExpoAsset
 * (AssetModule.kt: `openAssetResourceStream`) and copies the resource to cacheDir. In dev (http from Metro) the path is the same.
 */
export async function assetCacheFileUri(moduleId: number): Promise<string> {
  const { localUri } = await new Asset(Asset.fromModule(moduleId)).downloadAsync()
  if (!localUri?.startsWith('file://')) throw new Error(`asset copy is not a file:// uri: ${localUri}`)
  return localUri
}
