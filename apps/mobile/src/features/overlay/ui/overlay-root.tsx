import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import { LayoutAnimationConfig } from 'react-native-reanimated'

import { t } from '@/lib/i18n'
import { useRecordScan } from '@/lib/recent-scans'
import { Button } from '@/lib/ui/button'
import { Smooth } from '@/lib/ui/motion'
import { ErrorState } from '@/lib/ui/states'
import { space } from '@/lib/ui/tokens'
import { ScryNative, type LaunchPayload } from '../../../../modules/scry-native'
import { useLaunchPayload, useOverlayResolve } from '../data-access/use-overlay-resolve'
import { routeBack, scanOf, targetKey, type Target } from '../util/overlay-flow'
import { pendingLabel, sheetKind, sourceHeader } from '../util/sheet-state'
import { SheetFrame, SheetHeader, SheetStatus } from './sheet-frame'
import { SheetReveal, SheetSkeleton } from './sheet-reveal'
import { Body, ChooseBody, EmptyBody, MessageBody, OcrBody } from './sheet-states'

/** Стек шторки §4.5: Resolve → XRay (→ Trade | ArmGuard). Resolve — корень, не кадр. */
type Frame = { name: 'xray'; target: Target } | { name: 'trade'; mint: string; arm: boolean } | { name: 'armguard'; mint: string }

// Откладываем только модули карточек (scry-0ow.20): zod/кошелёк остаются в старте бандла (inlineRequires выключен).
const XrayRwaCard = lazy(() => import('@/features/xray/ui/rwa-card').then((m) => ({ default: m.XrayRwaCard })))
const XrayTickerCard = lazy(() => import('@/features/xray/ui/ticker-card').then((m) => ({ default: m.XrayTickerCard })))
const ArmGuardCard = lazy(() => import('@/features/guard/ui/arm-guard-card').then((m) => ({ default: m.ArmGuardCard })))
const TradeCard = lazy(() => import('@/features/trade/ui/trade-card').then((m) => ({ default: m.TradeCard })))
const TokenFrame = lazy(() => import('./token-frame').then((m) => ({ default: m.TokenFrame })))
const WalletSheet = lazy(() => import('@/features/xray/ui/wallet-sheet').then((m) => ({ default: m.WalletSheet })))
const TickerSheet = lazy(() => import('@/features/xray/ui/ticker-sheet').then((m) => ({ default: m.TickerSheet })))
const XrayWalletCard = lazy(() => import('@/features/xray/ui/wallet-card').then((m) => ({ default: m.XrayWalletCard })))

const tokenTarget = (mint: string): Target => ({ kind: 'token', mint, symbol: null, name: null })

function FrameView({ frame, push, back, close, onReady }: { frame: Frame; push: (f: Frame) => void; back: () => void; close: () => void; onReady: () => void }) {
  // Кошелёк и тикер в шторке — компактные (SheetWallet/SheetTicker); «Full X-Ray» раскрывает полную карточку на месте.
  const [full, setFull] = useState(false)
  if (frame.name === 'armguard') return <ArmGuardCard mint={frame.mint} onDone={back} />
  if (frame.name === 'trade') return <TradeCard guardSupported={frame.arm} mint={frame.mint} onArm={() => push({ name: 'armguard', mint: frame.mint })} onDone={back} />
  const { target } = frame
  const open = (x: Target) => push({ name: 'xray', target: x })
  switch (target.kind) {
    case 'token':
      return <TokenFrame mint={target.mint} onClose={close} onReady={onReady} onArm={() => push({ name: 'armguard', mint: target.mint })} onOpenToken={(mint) => open(tokenTarget(mint))} onTrade={(arm) => push({ name: 'trade', mint: target.mint, arm })} />
    case 'wallet':
      return full || target.postTimes?.length
        ? <XrayWalletCard address={target.address} onReady={onReady} postTimes={target.postTimes} token={target.token} />
        : <WalletSheet address={target.address} onFull={() => setFull(true)} onReady={onReady} token={target.token} />
    case 'rwa': return <XrayRwaCard onReady={onReady} onOpenToken={(mint) => open(tokenTarget(mint))} onTrade={(mint) => push({ name: 'trade', mint, arm: false })} query={target.query} />
    case 'ticker':
      return !full
        ? <TickerSheet onFull={() => setFull(true)} onOpenRwa={(query) => open({ kind: 'rwa', query })} onOpenToken={(mint) => open(tokenTarget(mint))} onReady={onReady} symbol={target.symbol} />
        : <XrayTickerCard onReady={onReady} onOpenRwa={(query) => open({ kind: 'rwa', query })} onOpenToken={(mint) => open(tokenTarget(mint))} symbol={target.symbol} />
  }
}

/** Результат под скелетом: проявление стартует, когда карточка сообщила о готовности данных (или ошибке); trade/armguard готовы сразу. */
function ResultSheet({ frame, label, canPop, back, close, push }: { frame: Frame; label: string | null; canPop: boolean; back: () => void; close: () => void; push: (f: Frame) => void }) {
  useRecordScan(frame.name === 'xray' ? scanOf(frame.target) : null)
  const [ready, setReady] = useState(frame.name !== 'xray')
  const onReady = useCallback(() => setReady(true), [])
  return (
    <SheetReveal label={label} ready={ready}>
      <View style={{ paddingBottom: space[6], paddingHorizontal: space[6], paddingTop: 20 }}>
        {canPop ? (
          <Smooth fade style={{ marginBottom: space[2] }}>
            <Button label={t('overlay.back')} onPress={back} variant="text" />
          </Smooth>
        ) : null}
        <Suspense fallback={null}><Smooth fade key={frame.name === 'xray' ? targetKey(frame.target) : frame.name}><FrameView back={back} close={close} frame={frame} onReady={onReady} push={push} /></Smooth></Suspense>
      </View>
    </SheetReveal>
  )
}

/** Корень OverlayActivity: payload и «назад» приходят из натива. */
export function OverlayRoot() {
  const launch = useLaunchPayload()
  return <OverlaySheet close={ScryNative.finishOverlay} launch={launch} onBack={ScryNative.addOverlayBackListener} />
}

/** Шторка по готовому payload. Из MainActivity (тап по посту песочницы) — те же resolve и карточки, что у PROCESS_TEXT; `onBack` там не нужен (Modal сам закрывается). */
export function OverlaySheet({ launch, close, onBack }: { launch: LaunchPayload | null | undefined; close: () => void; onBack?: (cb: () => void) => { remove(): void } }) {
  // Ручной ввод из пустого состояния: тот же поток resolve по введённому тексту.
  const [manual, setManual] = useState<string | null>(null)
  const payload = useMemo(() => (manual && launch !== undefined ? { source: launch?.source ?? 'process_text', text: manual } : launch), [launch, manual])
  const resolved = useOverlayResolve(payload)
  const [stack, setStack] = useState<Frame[]>([])

  // Новый запуск поверх живой шторки → начинаем с корня.
  useEffect(() => {
    setStack([])
    setManual(null)
  }, [launch])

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
    const sub = onBack?.(() => backRef.current())
    return () => sub?.remove()
  }, [onBack])

  // Повтор (refetch) — снова скелет, а не прошлая ошибка.
  const fetching = resolved.isFetching
  const kind = sheetKind({ payload, decision: fetching ? undefined : decision, error: !fetching && resolved.isError ? resolved.error : undefined, hasFrame: !!top })
  const label = useMemo(() => pendingLabel(payload), [payload])
  const retry = () => void resolved.refetch()
  const pick = (x: Target) => setStack([{ name: 'xray', target: x }])
  const src = sourceHeader(payload)
  const srcSub = src.chars === undefined ? undefined : t('overlay.chars', { count: src.chars })

  let header: ReactNode = null
  let body: ReactNode = null
  switch (kind) {
    case 'loading':
      body = <SheetSkeleton label={label} />
      break
    case 'ocr':
      header = <SheetHeader glyph={src.glyph} status={<SheetStatus>{t('overlay.status.reading')}</SheetStatus>} title={t(src.titleKey)} />
      body = <OcrBody onCancel={close} />
      break
    case 'result':
      body = top ? <ResultSheet back={back} canPop={canPop} close={close} frame={top} label={label} push={push} /> : null
      break
    case 'choose':
    case 'tx': {
      const targets = decision?.kind === 'choose' ? decision.targets : []
      const tx = kind === 'tx' && decision?.kind === 'choose'
      header = tx
        ? <SheetHeader glyph="↔" status={<SheetStatus>{t('overlay.status.from_link')}</SheetStatus>} sub={label ?? undefined} title={t('overlay.tx.header')} />
        : <SheetHeader glyph={src.glyph} status={<SheetStatus>{t('overlay.status.found', { count: targets.length })}</SheetStatus>} sub={srcSub} title={t(src.titleKey)} />
      body = <ChooseBody body={tx ? t('overlay.tx.body') : undefined} onPick={pick} targets={targets} title={tx && decision?.kind === 'choose' && decision.hint ? t(decision.hint) : t('overlay.found.title', { count: targets.length })} />
      break
    }
    case 'empty':
      header = <SheetHeader glyph={src.glyph} status={<SheetStatus>{t('overlay.status.nothing')}</SheetStatus>} sub={srcSub} title={t(src.titleKey)} />
      body = <EmptyBody assist={payload?.source === 'assist'} hint={decision?.kind === 'empty' && decision.hint ? t(decision.hint) : undefined} onSubmit={setManual} />
      break
    case 'notfound':
      header = <SheetHeader glyph="?" status={<SheetStatus>{t('overlay.status.not_found')}</SheetStatus>} sub={label ?? undefined} title={t('overlay.unknown_token')} />
      body = <MessageBody action={{ label: t('overlay.notfound.retry'), onPress: retry, testID: 'overlay-retry' }} body={t('overlay.notfound.body')} title={decision?.kind === 'empty' && decision.hint ? t(decision.hint) : ''} />
      break
    case 'offline':
      header = <SheetHeader glyph="–" status={<SheetStatus>{t('overlay.status.offline')}</SheetStatus>} sub={label ?? undefined} title={t('overlay.not_scanned')} />
      body = <MessageBody action={{ label: t('ui.try_again'), onPress: retry, testID: 'overlay-retry' }} body={t('overlay.offline.body')} title={t('overlay.offline.title')} />
      break
    case 'error':
      header = <SheetHeader glyph="–" sub={label ?? undefined} title={t('overlay.not_scanned')} />
      body = <Body><ErrorState body={t('overlay.error.body')} onRetry={retry} testID="overlay-error" title={decision?.kind === 'empty' && decision.hint ? t(decision.hint) : t('overlay.error')} /></Body>
      break
  }

  // skipEntering: whatever is on screen at the first frame (the native skeleton hands over) is not faded in; later state changes are.
  return (
    <LayoutAnimationConfig skipEntering>
      <SheetFrame header={header} onClose={close}>
        {body}
      </SheetFrame>
    </LayoutAnimationConfig>
  )
}
