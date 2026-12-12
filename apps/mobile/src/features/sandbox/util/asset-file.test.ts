import { Asset } from 'expo-asset'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { assetCacheFileUri } from './asset-file'

// Настоящий expo-asset; мокаем только нативную границу (ExpoAsset, реестр ассетов RN, резолвер uri).
const h = vi.hoisted(() => ({
  uri: 'src_assets_sandbox_jup_post',
  native: vi.fn(async (_uri: string, hash: string, type: string) => `file:///data/cache/ExponentAsset-${hash}.${type}`),
}))
vi.mock('expo-modules-core', () => ({
  Platform: { OS: 'android' },
  requireNativeModule: (n: string) => {
    if (n !== 'ExpoAsset') throw new Error(n)
    return { downloadAsync: h.native }
  },
  requireOptionalNativeModule: () => null,
}))
vi.mock('react-native', () => ({
  AssetRegistry: { getAssetByID: () => ({ name: 'jup-post', type: 'png', hash: 'abc', width: 10, height: 10 }) },
  PixelRatio: { get: () => 1 },
  NativeModules: {},
}))
vi.mock('expo-constants', () => ({ default: {} }))
vi.mock('expo/internal/bundle-origin', () => ({ getBundleOrigin: () => null }))
vi.mock('../../../../../../node_modules/expo-asset/build/resolveAssetSource.js', () => ({
  default: () => ({ uri: h.uri }),
  setCustomSourceTransformer: () => {},
}))

beforeEach(() => h.native.mockClear())

describe('share картинки песочницы: путь получения file:// (release/dev)', () => {
  it('регрессия причины: Asset.fromModule в release «скачан», downloadAsync не копирует, localUri без схемы', async () => {
    h.uri = 'src_assets_sandbox_jup_post'
    const a = await Asset.fromModule(1).downloadAsync()
    expect(h.native).not.toHaveBeenCalled()
    expect(a.localUri).toBe('src_assets_sandbox_jup_post')
  })

  it('release: ресурс APK копируется нативным ExpoAsset в file://', async () => {
    h.uri = 'src_assets_sandbox_jup_post'
    await expect(assetCacheFileUri(1)).resolves.toBe('file:///data/cache/ExponentAsset-abc.png')
    expect(h.native).toHaveBeenCalledWith('src_assets_sandbox_jup_post', 'abc', 'png')
  })

  it('dev: http от Metro уходит в нативный модуль, на выходе file://', async () => {
    h.uri = 'http://10.0.2.2:8081/assets/jup-post.png'
    await expect(assetCacheFileUri(1)).resolves.toBe('file:///data/cache/ExponentAsset-abc.png')
    expect(h.native).toHaveBeenCalledWith('http://10.0.2.2:8081/assets/jup-post.png', 'abc', 'png')
  })
})
