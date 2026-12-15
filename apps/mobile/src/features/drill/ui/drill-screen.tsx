import type { DrillResponse, DrillSetupResponse } from '@scry/shared'
import { useLocalSearchParams, useRouter, type Href } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Linking, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { useGuards } from '@/features/guard/data-access/use-guards'
import { ArmGuardCard } from '@/features/guard/ui/arm-guard-card'
import { useNet } from '@/features/cluster/data-access/use-net'
import { useRedPhoneGate } from '@/features/onboarding/data-access/use-red-phone-gate'
import { RedPhoneSheet } from '@/features/onboarding/ui/red-phone-sheet'
import { TradeCard } from '@/features/trade/ui/trade-card'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { explorerTxUrl } from '@/lib/explorer'
import { formatError, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { DevnetBadge, GuardBadge, Glyph } from '@/lib/ui/badge'
import { Button } from '@/lib/ui/button'
import { FactList, FactRow } from '@/lib/ui/fact-row'
import { Icon } from '@/lib/ui/icons'
import { BlinkDot, ScanLine } from '@/lib/ui/motion'
import { Screen } from '@/lib/ui/screen'
import { Bone, SkeletonRegion } from '@/lib/ui/skeleton'
import { ErrorState } from '@/lib/ui/states'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'
import { clearDrillSession, useDrillSession } from '../data-access/drill-session'
import { useDrillSetup, useDrillStart, useDrillStatus, useSetupRunning, useStartRunning } from '../data-access/use-drill'
import { DRILL_AMOUNT, DRILL_CLUSTER, isArmed, isDone, isPollTimeout, pullSeconds, recordedNote, runSteps, withoutHatchUsd, type StepState } from '../util/drill'

/** Screen frame: header with DEVNET, a "Drill: ..." strip with Leave, a scrollable body and a pinned bottom. */
function Frame({ children, footer, date, scrollEndKey }: { children: ReactNode; footer?: ReactNode; date?: string; scrollEndKey?: string | null }) {
  const router = useRouter()
  return (
    <Screen back={t('screen.drill.title')} footer={footer} right={<DevnetBadge />} scrollEndKey={scrollEndKey} testID="drill">
      <View accessibilityRole="summary" style={{ alignItems: 'center', backgroundColor: color.infoDim, flexDirection: 'row', gap: space[3], marginHorizontal: -space[6], marginTop: space[3], minHeight: 44, paddingHorizontal: space[6] }}>
        <Glyph shape="diamond" tone="info" />
        <Text style={{ flex: 1 }} tone="info" variant="label">{t('drill.banner_short')}</Text>
        <Button label={t('drill.leave')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} variant="text" />
      </View>
      {date ? <Note testID="drill-banner">{t('drill.banner', { date })}</Note> : null}
      <View style={{ height: space[6] }} />
      {children}
    </Screen>
  )
}

const Title = ({ children }: { children: string }) => <Text accessibilityLiveRegion="polite" accessibilityRole="header" variant="title">{children}</Text>

/** List step: number, title and description, plus a state label or a custom `right` action. */
export function Step({ n, total, title, desc, state, right, todoLabel }: { n: string; total: number; title: string; desc: string; state: StepState; right?: ReactNode; todoLabel?: string }) {
  const faint = state === 'todo'
  const stateText = state === 'todo' ? (todoLabel ?? t('drill.state.waiting')) : t(`drill.state.${state}`)
  return (
    <View accessibilityLabel={`${t('drill.step.a11y', { n: Number(n), total, title, state: stateText })}. ${desc}`} accessible style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[4], minHeight: 68, overflow: 'hidden', paddingVertical: space[2] }}>
      {state === 'active' ? <ScanLine /> : null}
      <Text style={{ width: 20 }} tone="inkFaint" variant="label">{n}</Text>
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: font.semibold }} tone={faint ? 'inkFaint' : 'ink'}>{title}</Text>
        <Text tone={faint ? 'inkFaint' : 'inkMuted'} variant="bodySm">{desc}</Text>
      </View>
      {right ??
        (state === 'done' ? <Icon name="check" /> : state === 'active' ? <BlinkDot /> : state === 'failed' ? <Text tone="danger" variant="label">{t('drill.state.failed')}</Text> : faint && todoLabel ? <Text tone="inkFaint" variant="label">{todoLabel}</Text> : null)}
    </View>
  )
}

export const Steps = ({ children }: { children: ReactNode }) => <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[6] }}>{children}</View>
const Note = ({ children, testID }: { children: string; testID?: string }) => <Text style={{ marginTop: space[4] }} testID={testID} tone="inkMuted" variant="bodySm">{children}</Text>

/** Value placeholder in a fact row of the result while its status is on the way: the label, the 48 dp height and the hairline of FactRow. */
function FactBone({ label, w }: { label: string; w: number }) {
  return (
    <View style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', justifyContent: 'space-between', minHeight: 48 }}>
      <Text tone="inkFaint" variant="label">{label}</Text>
      <Bone h={14} w={w} />
    </View>
  )
}

/** The finished drill. Without `data` (a finished drill reopened, status still loading) everything known stays real and only the values are placeholders. */
function Result({ setup, data }: { setup: DrillSetupResponse; data?: DrillResponse & { executionTx: string } }) {
  const saved = data ? data.savedPer100Usd : null
  const pull = data ? pullSeconds(data) : null
  const without = data ? withoutHatchUsd(data) : null
  const recorded = data ? recordedNote(data) : null
  return (
    <>
      <View style={{ alignSelf: 'flex-start' }}>
        <GuardBadge status="EXECUTED" />
      </View>
      <View style={{ marginTop: space[3] }}>
        <Title>{t('drill.title.executed')}</Title>
      </View>
      {saved === null ? null : (
        <>
          <Text style={{ marginTop: space[6] }} tone="inkFaint" variant="label">{t('drill.result.saved')}</Text>
          <View style={{ alignItems: 'baseline', flexDirection: 'row', gap: space[3], marginTop: space[1] }}>
            <Text variant="score">{formatUsd(saved, Number.isInteger(saved) ? 0 : 2)}</Text>
            <Text style={{ fontFamily: font.monoMedium, letterSpacing: 0 }} tone="inkMuted" variant="heading">{t('drill.result.per100')}</Text>
          </View>
        </>
      )}
      {/* The note already says where the rug was recorded, so it replaces the generic line. */}
      {recorded ? <Text style={{ marginTop: space[4] }} testID="drill-recorded">{t(recorded)}</Text> : <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t('drill.result.note')}</Text>}
      <View style={{ alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: space[2], marginTop: space[3] }}>
        <ComputedBySCRY />
        <CoinGeckoAttribution />
      </View>
      <View style={{ marginTop: space[6] }}>
        {data ? (
          <FactList>
            <FactRow label={t('drill.fact.tx')} onPressValue={() => void Linking.openURL(explorerTxUrl(data.executionTx, DRILL_CLUSTER))} testID="drill-explorer" value={t('incident.explorer')} />
            {pull === null ? null : <FactRow label={t('drill.fact.pull')} value={t('drill.fact.pull_value', { n: pull })} />}
            {without === null ? null : <FactRow label={t('drill.fact.without')} testID="drill-without" tone="caution" value={t('drill.fact.without_value', { from: formatUsd(100, 0), to: formatUsd(without, 2) })} />}
            <FactRow label={t('drill.fact.pack')} value={setup.pack.title} />
          </FactList>
        ) : (
          <FactList>
            <SkeletonRegion testID="drill-result-skeleton">
              <FactBone label={t('drill.fact.tx')} w={96} />
              <FactBone label={t('drill.fact.pull')} w={80} />
            </SkeletonRegion>
            <FactRow label={t('drill.fact.pack')} value={setup.pack.title} />
          </FactList>
        )}
      </View>
      <Note testID="drill-banner">{t('drill.banner', { date: setup.pack.incidentDate.slice(0, 10) })}</Note>
    </>
  )
}

function Running({ setup, onAgain, fromJudge, finished }: { setup: DrillSetupResponse; onAgain: () => void; fromJudge: boolean; /** This drill already finished on this device (its call rang). */ finished: boolean }) {
  const router = useRouter()
  const date = setup.pack.incidentDate.slice(0, 10)
  const { data, error } = useDrillStatus(setup)
  if (isPollTimeout(error)) {
    return (
      <Frame date={date}>
        <ErrorState body={t('drill.error', { msg: t('drill.timeout') })} onRetry={onAgain} retryLabel={t('drill.again')} title={t('drill.title.failed')} />
      </Frame>
    )
  }
  // A finished drill reopened: until its status arrives, the result's own frame with placeholders for the values, not "Drill running."
  if (isDone(data) || (!data && !error && finished)) {
    return (
      <Frame
        footer={
          fromJudge ? (
            // Stacked: "Back to Judge mode" does not fit a half-width button on one line.
            <View style={{ gap: space[2] }}>
              <Button label={t('tour.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/judge' as Href))} testID="drill-back-to-judge" />
              <Button label={t('drill.again')} onPress={onAgain} variant="secondary" />
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: space[2] }}>
              <View style={{ flex: 1 }}><Button fill label={t('drill.again')} onPress={onAgain} variant="secondary" /></View>
              <View style={{ flex: 1 }}><Button fill label={t('drill.done')} onPress={() => router.replace('/(tabs)/shields' as Href)} /></View>
            </View>
          )
        }
      >
        <Result data={isDone(data) ? data : undefined} setup={setup} />
      </Frame>
    )
  }
  const status = data?.status ?? 'running'
  const [s1, s2, s3, s4] = runSteps(status)
  const line = (kind: string, fallbackKey: string) => {
    const e = data?.timeline.find((x) => x.kind === kind)
    return e ? t(e.text) : t(fallbackKey)
  }
  return (
    <Frame date={date} footer={status === 'failed' ? <Button label={t('drill.again')} onPress={onAgain} variant="secondary" /> : undefined}>
      <Title>{t(status === 'failed' ? 'drill.title.failed' : 'drill.title.running')}</Title>
      <Steps>
        <Step desc={line('start', 'drill.run.running_desc')} n="01" state={s1} total={4} title={t('drill.run.running')} />
        <Step desc={line('lp_removed', 'drill.run.triggered_desc')} n="02" state={s2} total={4} title={t('drill.run.triggered')} />
        <Step desc={t('drill.run.executed_desc')} n="03" state={s3} total={4} title={t('drill.run.executed')} />
        <Step desc={t('drill.run.phone_desc')} n="04" state={s4} total={4} title={t('drill.run.phone')} todoLabel={t('drill.state.waiting')} />
      </Steps>
      <Note>{t('drill.run.note')}</Note>
    </Frame>
  )
}

/** Judge mode: setup -> Buy + Arm (Guarded Trade) -> Start -> status -> call -> Explorer. */
export function DrillScreen() {
  const { account, busy, connect } = useWalletSession()
  const setup = useDrillSetup()
  const start = useDrillStart(account?.address)
  // The Judge Tour may have set the drill up already (or be setting it up): reuse it instead of a second setup.
  const session = useDrillSession(account?.address)
  const fromJudge = useLocalSearchParams<{ from?: string }>().from === 'judge'
  const setupRunning = useSetupRunning()
  const startRunning = useStartRunning()
  const s = setup.data ?? session?.setup
  const net = useNet()
  const guards = useGuards(!!s)
  const armed = isArmed(guards.data?.guards, s?.mint ?? '')
  const [arming, setArming] = useState(false)
  // Dismissing a failed buy remounts TradeCard (a new quote); otherwise the user is stuck until Leave.
  const [tradeKey, setTradeKey] = useState(0)
  const { setCluster } = useAppCluster()
  const [quotedId, setQuotedId] = useState<string | null>(null) // scroll to Buy once per drill, after the first quote has laid out
  const rp = useRedPhoneGate() // the drill rings through Red Phone: ask for Red Phone setup before drill Setup (once per visit; Start is not gated), as with Test call

  if (s && (start.isSuccess || !!session?.startedAt)) {
    return (
      <Running
        onAgain={() => {
          clearDrillSession()
          setup.reset()
          start.reset()
          setArming(false)
        }}
        finished={!!session?.rangAt}
        fromJudge={fromJudge}
        setup={s}
      />
    )
  }

  // The step 01 action is at the bottom, full width (native Seeker button, 56 dp; "Switch to Devnet" is long); Start appears once setup is ready.
  const action =
    net !== 'devnet' ? (
      <Button label={t('drill.switch_devnet')} onPress={() => setCluster('solana:devnet')} testID="drill-switch-devnet" />
    ) : !account ? (
      <WalletConnectButton button={<Button disabled={busy} label={t('wallet.connect')} onPress={() => void connect()} testID="wallet-connect" />} />
    ) : !s ? (
      <Button disabled={setup.isPending || setupRunning} label={t(setup.isPending || setupRunning ? 'drill.btn.setup_busy' : setup.isError ? 'ui.try_again' : 'drill.btn.setup')} onPress={() => rp.gate(() => setup.mutate(account.address))} testID="drill-setup" />
    ) : (
      <Button disabled={start.isPending || startRunning || !armed} label={t(armed ? 'drill.step.start' : guards.isError ? 'drill.btn.start_unknown' : 'drill.btn.start_locked')} onPress={() => start.mutate(s.drillId)} testID="drill-start" />
    )

  return (
    <Frame date={s?.pack.incidentDate.slice(0, 10)} footer={rp.open ? undefined : action} scrollEndKey={quotedId === s?.drillId ? quotedId : null}>
      <Title>{t('drill.title.setup')}</Title>
      {rp.open ? <View style={{ marginTop: space[4] }}><RedPhoneSheet onClose={rp.close} onProceed={rp.proceed} request={rp.request} status={rp.status} /></View> : null}
      <Steps>
        <Step desc={t(s ? 'drill.step.setup_done' : setup.isPending || setupRunning ? 'drill.step.setup_busy' : 'drill.step.setup_todo')} n="01" total={3} state={s ? 'done' : setup.isError ? 'failed' : 'active'} title={t('drill.step.setup')} />
        <Step desc={s ? t('drill.step.buy_desc', { symbol: `$${s.symbol}` }) : t('drill.step.buy_desc_pre')} n="02" total={3} state={armed ? 'done' : s ? 'active' : 'todo'} title={t('drill.step.buy')} todoLabel={t('drill.state.locked')} />
        <Step desc={t(armed ? 'drill.step.start_desc' : 'drill.step.start_locked')} n="03" total={3} state={armed ? 'open' : 'todo'} title={t('drill.step.start')} todoLabel={t('drill.state.locked')} />
      </Steps>
      {s ? (
        <>
          <Note>{t('drill.pack', { title: s.pack.title })}</Note>
          <View style={{ marginTop: space[4] }}>
            {armed ? (
              <View accessibilityLiveRegion="polite" style={{ alignItems: 'center', backgroundColor: color.bg100, borderRadius: radius.md, flexDirection: 'row', gap: space[3], padding: space[4] }} testID="drill-armed">
                <Icon name="check" />
                <Text style={{ flex: 1 }}>{t('drill.armed_summary', { symbol: `$${s.symbol}` })}</Text>
              </View>
            ) : arming ? <ArmGuardCard mint={s.mint} onDone={() => setArming(false)} /> : <TradeCard fixed={DRILL_AMOUNT} guardSupported key={tradeKey} mint={s.mint} onQuote={() => setQuotedId(s.drillId)} onArm={() => setArming(true)} onDone={() => setTradeKey((k) => k + 1)} />}
          </View>
        </>
      ) : (
        <Note>{t('drill.note')}</Note>
      )}
      {guards.isError ? <ErrorState body={t('drill.guards_error_body')} onRetry={() => void guards.refetch()} retryLabel={t('ui.try_again')} title={t('drill.guards_error')} /> : null}
      {setup.isError || start.isError ? (
        <Text style={{ marginTop: space[4] }} tone="danger" variant="bodySm">{t('drill.error', { msg: formatError(setup.error ?? start.error) })}</Text>
      ) : null}
    </Frame>
  )
}
