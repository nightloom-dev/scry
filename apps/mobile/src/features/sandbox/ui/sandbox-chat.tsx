import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router'
import { useCallback, useRef, useState } from 'react'
import { Alert, Image, Modal, Pressable, ScrollView, Share, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { OverlaySheet } from '@/features/overlay/ui/overlay-root'
import { t } from '@/lib/i18n'
import { DevnetBadge } from '@/lib/ui/badge'
import { Button } from '@/lib/ui/button'
import { Icon } from '@/lib/ui/icons'
import { Text } from '@/lib/ui/text'
import { color, font, space } from '@/lib/ui/tokens'
import { ScryNative, type LaunchPayload } from '../../../../modules/scry-native'
import { assetCacheFileUri } from '../util/asset-file'
import { type IMAGE_KEYS, sandboxPosts, type SandboxPost, scanText } from '../util/sandbox-config'

// IMAGE_KEYS to assets (Metro needs a static require).
const IMAGES: Record<(typeof IMAGE_KEYS)[number], number> = {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro needs a static require for bundled images
  'jup-post': require('@/assets/sandbox/jup-post.png') as number,
}

async function shareImage(key: keyof typeof IMAGES) {
  try {
    const localUri = await assetCacheFileUri(IMAGES[key])
    await ScryNative.shareImage(localUri)
  } catch (e) {
    console.warn(`sandbox share failed: ${e instanceof Error ? e.message : String(e)}`)
    Alert.alert(t('sandbox.share_failed'))
  }
}

/** A chat post: the author above the bubble; text selection and sharing work on the bubble. */
function Post({ post, onScan }: { post: SandboxPost; onScan: () => void }) {
  const { image } = post
  return (
    <View style={{ alignSelf: 'flex-start', maxWidth: 300 }}>
      <Text style={{ paddingBottom: space[1], paddingLeft: space[1] }} tone="inkFaint" variant="bodySm">{post.author}</Text>
      <Pressable
        accessibilityHint={t('sandbox.tap_hint')}
        accessibilityRole="button"
        // A long press starts system text selection, not a tap. Without onLongPress, Pressability does not cancel onPress and the sheet would open over the selection toolbar.
        onLongPress={() => {}}
        onPress={onScan}
        style={({ pressed }) => ({ backgroundColor: pressed ? color.line : color.bg200, borderBottomLeftRadius: 4, borderBottomRightRadius: 16, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingHorizontal: 14, paddingVertical: 10 })}
        testID={`sandbox-post-${post.id}`}>
        <Text selectable style={{ fontSize: 15 }}>{post.text}</Text>
        {image ? (
          // Tapping the image also scans the post; a long press shares it (e2e longPressOn finds it by accessibilityLabel).
          <Pressable accessibilityHint={t('sandbox.tap_hint')} accessibilityLabel={t('sandbox.image.share')} onLongPress={() => shareImage(image)} onPress={onScan} style={({ pressed }) => ({ marginTop: space[2], opacity: pressed ? 0.7 : 1 })}>
            {/* A bundled image carries its asset height (360) as base style, so the height is set here: aspectRatio alone leaves a 360-tall crop. */}
            <Image source={IMAGES[image]} style={{ borderRadius: 10, height: (232 * 360) / 1080, width: 232 }} />
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" onPress={() => (image ? shareImage(image) : Share.share({ message: post.text }))} style={{ alignSelf: 'flex-start', justifyContent: 'center', marginTop: space[1], minHeight: 48, minWidth: 48 }}>
          <Text tone="inkMuted" variant="label">{t('sandbox.share')}</Text>
        </Pressable>
      </Pressable>
    </View>
  )
}

export function SandboxChat() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const tourActive = useLocalSearchParams<{ from?: string }>().from === 'judge'
  const [scan, setScan] = useState<LaunchPayload | null>(null)
  const closeSheet = useCallback(() => setScan(null), [])
  // Back as in OverlayActivity (ADR-0009): the sheet subscribes, and system back pops one stack frame.
  const backCb = useRef<(() => void) | null>(null)
  const onBack = useCallback((cb: () => void) => {
    backCb.current = cb
    return { remove: () => { backCb.current = null } }
  }, [])
  return (
    <View style={{ backgroundColor: color.bg000, flex: 1, paddingTop: insets.top }}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={{ alignItems: 'center', borderBottomColor: color.line, borderBottomWidth: 1, flexDirection: 'row', gap: space[1], height: 48, paddingLeft: space[1], paddingRight: space[4] }}>
        <Pressable accessibilityLabel={t('ui.back')} accessibilityRole="button" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={{ alignItems: 'center', height: 44, justifyContent: 'center', width: 44 }}>
          <Icon name="back" />
        </Pressable>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ backgroundColor: color.bg200, borderRadius: 16, height: 32, width: 32 }} />
        <Text accessibilityRole="header" style={{ fontFamily: font.semibold, marginLeft: space[2] }}>{t('sandbox.title')}</Text>
      </View>
      <ScrollView contentContainerStyle={{ alignItems: 'flex-start', gap: space[3], padding: space[4] }} style={{ flex: 1 }}>
        <Text accessibilityLabel={t('sandbox.hint_a11y')} tone="inkMuted" variant="bodySm">{t('sandbox.hint')}</Text>
        {sandboxPosts.map((p) => (
          <Post key={p.id} onScan={() => setScan({ source: 'process_text', text: scanText(p) })} post={p} />
        ))}
      </ScrollView>
      <View style={{ backgroundColor: color.bg100, borderTopColor: color.line, borderTopWidth: 1, paddingBottom: insets.bottom + space[4], paddingHorizontal: space[6], paddingTop: space[4] }}>
        <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text variant="label">{t('sandbox.badge')}</Text>
          <DevnetBadge />
        </View>
        <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t('screen.sandbox.desc')}</Text>
        {tourActive ? (
          <View style={{ marginTop: space[3] }}>
            <Button label={t('tour.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/judge' as Href))} testID="sandbox-back-to-judge" variant="secondary" />
          </View>
        ) : null}
      </View>
      <Modal animationType="fade" onRequestClose={() => (backCb.current ? backCb.current() : closeSheet())} statusBarTranslucent transparent visible={scan !== null}>
        {scan ? <OverlaySheet close={closeSheet} launch={scan} onBack={onBack} /> : null}
      </Modal>
    </View>
  )
}
