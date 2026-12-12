import { describe, expect, it } from 'vitest'

import { assetCacheFileUri, type AssetDescriptor } from './asset-file'

const src: AssetDescriptor = { name: 'jup-post', type: 'png', hash: 'abc', uri: 'assets_sandbox_jup_post' }

// Фейк повторяет контракт expo-asset: свежий экземпляр не «скачан», downloadAsync кладёт файл в кэш.
function fake(result: string | null) {
  const made: AssetDescriptor[] = []
  return {
    made,
    make: (d: AssetDescriptor) => (made.push(d), { downloadAsync: async () => ({ localUri: result }) }),
  }
}

describe('assetCacheFileUri (share картинки песочницы, release)', () => {
  it('ресурс APK (uri без схемы): свежий дескриптор → file:// в кэше', async () => {
    const f = fake('file:///data/user/0/app/cache/ExponentAsset-abc.png')
    await expect(assetCacheFileUri(src, f.make)).resolves.toBe('file:///data/user/0/app/cache/ExponentAsset-abc.png')
    expect(f.made).toEqual([src])
  })

  it.each([null, 'assets_sandbox_jup_post', 'http://x/y.png'])('не file:// (%s) — ошибка', async (bad) => {
    await expect(assetCacheFileUri(src, fake(bad).make)).rejects.toThrow('file://')
  })
})
