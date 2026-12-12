import { Asset } from 'expo-asset'
import * as Sharing from 'expo-sharing'
import { Alert, Image, Pressable, Share, Text, View } from 'react-native'

import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { t } from '@/lib/i18n'
import { assetCacheFileUri } from '../util/asset-file'
import { type IMAGE_KEYS, sandboxPosts, type SandboxPost } from '../util/sandbox-config'

// Ключи IMAGE_KEYS -> ассеты (Metro: статический require).
const IMAGES: Record<(typeof IMAGE_KEYS)[number], number> = {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  'jup-post': require('@/assets/sandbox/jup-post.png') as number,
}

async function shareImage(key: keyof typeof IMAGES) {
  try {
    const { name, type, hash, uri } = Asset.fromModule(IMAGES[key])
    const localUri = await assetCacheFileUri({ name, type, hash, uri }, (d) => new Asset(d))
    await Sharing.shareAsync(localUri, { mimeType: 'image/png' })
  } catch {
    Alert.alert(t('sandbox.share_failed'))
  }
}

function Post({ post }: { post: SandboxPost }) {
  const { image } = post
  return (
    <View className="max-w-[88%] gap-2 self-start rounded-2xl rounded-tl-sm bg-neutral-100 p-3 dark:bg-neutral-800">
      <Text className="text-xs font-semibold text-muted">{post.author}</Text>
      <Text className="text-foreground" selectable>
        {post.text}
      </Text>
      {image ? (
        <Pressable accessibilityLabel={t('sandbox.image.share')} onLongPress={() => shareImage(image)}>
          <Image className="h-32 w-full rounded-lg" resizeMode="contain" source={IMAGES[image]} />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        onPress={() => (image ? shareImage(image) : Share.share({ message: post.text }))}
      >
        <Text className="text-xs text-accent">{t('sandbox.share')}</Text>
      </Pressable>
    </View>
  )
}

export function SandboxChat() {
  return (
    <ShellUiPage contentClassName="gap-3 pt-4">
      <Text className="text-center text-xs text-muted">{t('screen.sandbox.desc')}</Text>
      {sandboxPosts.map((p) => (
        <Post key={p.id} post={p} />
      ))}
    </ShellUiPage>
  )
}
