import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, PanResponder, Pressable, ScrollView, Text, View } from 'react-native'

import { useGuards } from '@/features/guard/data-access/use-guards'
import { canCancel } from '@/features/guard/util/guard'
import { t } from '@/lib/i18n'
import { ellipsify } from '@/lib/format'
import { ScryNative } from '../../../../modules/scry-native'
import { useLaunchPayload, useOverlayResolve } from '../data-access/use-overlay-resolve'
import { routeBack, targetKey, type Target } from '../util/overlay-flow'

/** Стек шторки §4.5: Resolve → XRay (→ Trade | ArmGuard). Resolve — корень, не кадр. */
type Frame = { name: 'xray'; target: Target } | { name: 'trade'; mint: string; guardSupported: boolean } | { name: 'armguard'; mint: string }

const SWIPE_CLOSE_DY = 80

// Откладываем только модули карточек (scry-0ow.20): zod/heroui/кошелёк остаются в старте бандла (inlineRequires выключен).
const XrayRwaCard = lazy(() => import('@/features/xray/ui/rwa-card').then((m) => ({ default: m.XrayRwaCard })))
const XrayTickerCard = lazy(() => import('@/features/xray/ui/ticker-card').then((m) => ({ default: m.XrayTickerCard })))
const ArmGuardCard = lazy(() => import('@/features/guard/ui/arm-guard-card').then((m) => ({ default: m.ArmGuardCard })))
const TradeCard = lazy(() => import('@/features/trade/ui/trade-card').then((m) => ({ default: m.TradeCard })))
const XrayTokenCard = lazy(() => import('@/features/xray/ui/xray-card').then((m) => ({ default: m.XrayTokenCard })))
const XrayWalletCard = lazy(() => import('@/features/xray/ui/wallet-card').then((m) => ({ default: m.XrayWalletCard })))

function targetLabel(x: Target) {
  if (x.kind === 'token') return x.symbol ?? x.name ?? ellipsify(x.mint, 4)
  if (x.kind === 'wallet') return ellipsify(x.address, 4)
  if (x.kind === 'rwa') return x.query
  return `$${x.symbol}`
}

const tokenTarget = (mint: string): Target => ({ kind: 'token', mint, symbol: null, name: null })

/** Направление guard→xray (INV-12): «уже под защитой» считает шторка, карточка X-Ray про guard не знает. */
function TokenFrame({ mint, push, open }: { mint: string; push: (f: Frame) => void; open: (x: Target) => void }) {
  const armed = useGuards(true).data?.guards.some((g) => g.mint === mint && canCancel(g)) ?? false
  return <XrayTokenCard armed={armed} mint={mint} onArm={() => push({ name: 'armguard', mint })} onOpenToken={(m) => open(tokenTarget(m))} onTrade={(guardSupported) => push({ name: 'trade', mint, guardSupported })} />
}

function FrameView({ frame, push, back }: { frame: Frame; push: (f: Frame) => void; back: () => void }) {
  if (frame.name === 'armguard') return <ArmGuardCard mint={frame.mint} onDone={back} />
  if (frame.name === 'trade') return <TradeCard guardSupported={frame.guardSupported} mint={frame.mint} onArm={() => push({ name: 'armguard', mint: frame.mint })} onDone={back} />
  const { target } = frame
  const open = (x: Target) => push({ name: 'xray', target: x })
  switch (target.kind) {
    case 'token':
      return <TokenFrame mint={target.mint} open={open} push={push} />
    case 'wallet': return <XrayWalletCard address={target.address} postTimes={target.postTimes} token={target.token} />
    case 'rwa': return <XrayRwaCard onOpenToken={(mint) => open(tokenTarget(mint))} query={target.query} />
    case 'ticker':
      return <XrayTickerCard onOpenRwa={(query) => open({ kind: 'rwa', query })} onOpenToken={(mint) => open(tokenTarget(mint))} symbol={target.symbol} />
  }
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
  // При единственной цели корень лежит в стеке, как только поверх него что-то открыли; из корня «назад» = закрыть.
  const canPop = stack.length > (decision?.kind === 'open' ? 1 : 0)

  // Кадр поверх текущего (clone → original): без стека корневая цель открывалась бы заново.
  const push = useCallback((f: Frame) => setStack((s) => [...(s.length ? s : top ? [top] : []), f]), [top])

  const back = useCallback(() => routeBack(canPop, () => setStack((s) => s.slice(0, -1)), close), [canPop, close])
  const backRef = useRef(back)
  backRef.current = back
  // «Назад» шторки приходит нативно из OverlayActivity (ADR-0009), не через общий на рантайм хендлер RN.
  useEffect(() => {
    const sub = ScryNative.addOverlayBackListener(() => backRef.current())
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
  else if (top) body = <FrameView back={back} frame={top} push={push} />
  else if (decision?.kind === 'choose') body = <Choose onPick={(x) => setStack([{ name: 'xray', target: x }])} targets={decision.targets} />
  else if (decision?.kind === 'empty' || payload === null) {
    body = (
      <View className="gap-2">
        <Text className="text-lg font-semibold text-foreground">{t('overlay.empty.title')}</Text>
        <Text className="text-muted">{decision?.kind === 'empty' && decision.hint ? t(decision.hint) : t(payload?.source === 'assist' ? 'overlay.empty.assist' : 'overlay.empty.hint')}</Text>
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
          <Suspense fallback={<ActivityIndicator accessibilityLabel={t('overlay.loading')} />}>{body}</Suspense>
        </ScrollView>
      </View>
    </View>
  )
}
