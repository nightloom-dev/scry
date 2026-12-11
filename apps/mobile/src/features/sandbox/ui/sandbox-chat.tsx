import { Image, Pressable, Share, Text, View } from 'react-native'

import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { t } from '@/lib/i18n'
import { sandboxPosts, type SandboxPost } from '../util/sandbox-config'

// Ключи IMAGE_KEYS -> ассеты (Metro: статический импорт).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const IMAGES = { 'jup-post': require('../../../../assets/sandbox/jup-post.png') as number }

function Post({ post }: { post: SandboxPost }) {
  // ponytail: RN Share на Android шарит только текст; файл-share картинки (expo-sharing) — отдельная задача.
  const share = () => Share.share({ message: post.text })
  return (
    <View className="max-w-[88%] gap-2 self-start rounded-2xl rounded-tl-sm bg-neutral-100 p-3 dark:bg-neutral-800">
      <Text className="text-xs font-semibold text-muted">{post.author}</Text>
      <Text className="text-foreground" selectable>
        {post.text}
      </Text>
      {post.image ? (
        <Pressable accessibilityLabel={t('sandbox.image.share')} onLongPress={share}>
          <Image className="h-40 w-full rounded-lg" resizeMode="contain" source={IMAGES[post.image]} />
        </Pressable>
      ) : null}
      <Pressable accessibilityRole="button" onPress={share}>
        <Text className="text-xs text-accent">{t('sandbox.share')}</Text>
      </Pressable>
    </View>
  )
}

export function SandboxChat() {
  return (
    <ShellUiPage contentClassName="gap-3 pt-4">
      <Text className="text-center text-xs text-muted">{t('sandbox.hint')}</Text>
      {sandboxPosts.map((p) => (
        <Post key={p.id} post={p} />
      ))}
    </ShellUiPage>
  )
}
