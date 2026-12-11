import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, PanResponder, Pressable, ScrollView, Text, View } from 'react-native'

import { ellipsify } from '@/features/wallet/util/ellipsify'
import { XrayTokenCard } from '@/features/xray/ui/xray-card'
import { t } from '@/lib/i18n'
import { ScryNative } from '../../../../modules/scry-native'
import { useLaunchPayload, useOverlayResolve } from '../data-access/use-overlay-resolve'
import { targetKey, type Target } from '../util/overlay-flow'

/** Стек шторки §4.5: Resolve → XRay (→ Trade, ArmGuard — scry-0ow.12). Resolve — корень, не кадр. */
type Frame = { name: 'xray'; target: Target }

const SWIPE_CLOSE_DY = 80

function targetLabel(x: Target) {
  if (x.kind === 'token') return x.symbol ?? x.name ?? x.mint.slice(0, 8)
  if (x.kind === 'wallet') return ellipsify(x.address, 4)
  return `$${x.symbol}`
}

function Stub() {
  return <Text className="text-muted">{t('overlay.soon')}</Text>
}

function FrameView({ frame: { target } }: { frame: Frame }) {
  // ponytail: wallet/ticker/rwa — scry-0ow.9
  return target.kind === 'token' ? <XrayTokenCard mint={target.mint} /> : <Stub />
}

function Choose({ targets, onPick }: { targets: Target[]; onPick: (x: Target) => void }) {
  return (
    <View className="gap-3">
      <Text className="text-lg font-semibold text-foreground">{t('overlay.choose')}</Text>
      {targets.map((x) => (
        <Pressable
          accessibilityRole="button"
          className="flex-row items-center justify-between rounded-xl bg-neutral-100 p-3 dark:bg-neutral-900"
          key={targetKey(x)}
          onPress={() => onPick(x)}
        >
          <Text className="font-semibold text-foreground">{targetLabel(x)}</Text>
          <Text className="text-muted">{t(`overlay.target.${x.kind}`)}</Text>
        </Pressable>
      ))}
    </View>
  )
}

export function OverlayRoot() {
  const payload = useLaunchPayload()
  const resolved = useOverlayResolve(payload)
  const [stack, setStack] = useState<Frame[]>([])
  const close = useCallback(() => ScryNative.finishOverlay(), [])

  // Новый запуск поверх живой шторки → начинаем с корня.
  useEffect(() => setStack([]), [payload])

  const decision = resolved.data
  const top = stack[stack.length - 1] ?? (decision?.kind === 'open' ? ({ name: 'xray', target: decision.target } as Frame) : undefined)
  const canPop = stack.length > 0

  const back = useCallback(() => {
    if (canPop) setStack((s) => s.slice(0, -1))
    else close()
  }, [canPop, close])
  const backRef = useRef(back)
  backRef.current = back
  // ponytail: один JS-рантайм на обе Activity, хендлер «назад» общий. Риск: (1) шторка в фоне + MainActivity на экране →
  // «назад» проглатывается этим хендлером; (2) MainActivity смонтирована после шторки → «назад» листает стек приложения.
  // Исправление — нативная маршрутизация «назад» (отдельная задача native).
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => (backRef.current(), true))
    return () => sub.remove()
  }, [])

  const swipe = useMemo(
    () => PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => g.dy > 10 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderRelease: (_, g) => { if (g.dy > SWIPE_CLOSE_DY) close() },
    }),
    [close],
  )

  let body
  if (resolved.isError) body = <Text className="text-foreground">{t('overlay.error')}</Text>
  else if (top) body = <FrameView frame={top} />
  else if (decision?.kind === 'choose') body = <Choose onPick={(x) => setStack([{ name: 'xray', target: x }])} targets={decision.targets} />
  else if (decision?.kind === 'empty' || payload === null) {
    body = (
      <View className="gap-2">
        <Text className="text-lg font-semibold text-foreground">{t('overlay.empty.title')}</Text>
        <Text className="text-muted">{decision?.kind === 'empty' && decision.hint ? t(decision.hint) : t('overlay.empty.hint')}</Text>
      </View>
    )
  } else body = <ActivityIndicator accessibilityLabel={t('overlay.loading')} />

  return (
    <View className="flex-1 justify-end">
      <Pressable accessibilityLabel={t('overlay.close')} className="flex-1" onPress={close} />
      <View className="max-h-[85%] rounded-t-3xl bg-white dark:bg-black">
        <View {...swipe.panHandlers} className="items-center py-3">
          <View className="h-1.5 w-10 rounded-full bg-neutral-400" />
        </View>
        <ScrollView contentContainerClassName="gap-4 px-4 pb-6">
          {canPop ? (
            <Pressable accessibilityRole="button" onPress={back}>
              <Text className="text-muted">{t('overlay.back')}</Text>
            </Pressable>
          ) : null}
          {body}
        </ScrollView>
      </View>
    </View>
  )
}
