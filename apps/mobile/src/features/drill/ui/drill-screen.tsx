import type { DrillResponse, DrillSetupResponse } from '@scry/shared'
import { useRouter, type Href } from 'expo-router'
import type { ReactNode } from 'react'
import { Linking, Pressable, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { useNet } from '@/features/cluster/data-access/use-net'
import { TradeCard } from '@/features/trade/ui/trade-card'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { explorerTxUrl } from '@/lib/explorer'
import { formatError, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { DevnetBadge, GuardBadge, Glyph } from '@/lib/ui/badge'
import { Button } from '@/lib/ui/button'
import { Icon } from '@/lib/ui/icons'
import { BlinkDot, ScanLine } from '@/lib/ui/motion'
import { Screen } from '@/lib/ui/screen'
import { ErrorState } from '@/lib/ui/states'
import { Text } from '@/lib/ui/text'
import { color, font, space } from '@/lib/ui/tokens'
import { useDrillSetup, useDrillStart, useDrillStatus } from '../data-access/use-drill'
import { DRILL_CLUSTER, isDone, isPollTimeout, runSteps, type StepState } from '../util/drill'

/** Каркас экрана по макетам Drill: шапка с DEVNET, полоса «Drill: …» с Leave, прокручиваемое тело, закреплённый низ. */
function Frame({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  const router = useRouter()
  return (
    <Screen back={t('screen.drill.title')} footer={footer} right={<DevnetBadge />} testID="drill">
      <View accessibilityRole="summary" style={{ alignItems: 'center', backgroundColor: color.infoDim, flexDirection: 'row', gap: space[3], marginHorizontal: -space[6], marginTop: space[3], minHeight: 44, paddingHorizontal: space[6] }} testID="drill-banner">
        <Glyph shape="diamond" tone="info" />
        <Text style={{ flex: 1 }} tone="info" variant="label">{t('drill.banner_short')}</Text>
        <Button label={t('drill.leave')} onPress={() => router.back()} variant="text" />
      </View>
      <View style={{ height: space[6] }} />
      {children}
    </Screen>
  )
}

const Title = ({ children }: { children: string }) => <Text accessibilityLiveRegion="polite" accessibilityRole="header" variant="title">{children}</Text>

/** Шаг списка: номер mono, заголовок и описание, справа — состояние (галочка, мигающая точка, подпись) или действие. */
function Step({ n, title, desc, state, right, todoLabel }: { n: string; title: string; desc: string; state: StepState; right?: ReactNode; todoLabel?: string }) {
  const faint = state === 'todo'
  return (
    <View style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[4], minHeight: 68, overflow: 'hidden', paddingVertical: space[2] }}>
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

const Steps = ({ children }: { children: ReactNode }) => <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[6] }}>{children}</View>
const Note = ({ children }: { children: string }) => <Text style={{ marginTop: space[4] }} tone="inkMuted" variant="bodySm">{children}</Text>

function FactLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[4], height: 44, justifyContent: 'space-between' }}>
      <Text tone="inkFaint" variant="label">{label}</Text>
      {children}
    </View>
  )
}

function Result({ setup, data }: { setup: DrillSetupResponse; data: DrillResponse & { executionTx: string } }) {
  const saved = data.savedPer100Usd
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
      <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t('drill.result.note')}</Text>
      <View style={{ alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: space[2], marginTop: space[3] }}>
        <ComputedBySCRY />
        <CoinGeckoAttribution />
      </View>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[6] }}>
        <FactLine label={t('drill.fact.tx')}>
          <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(explorerTxUrl(data.executionTx, DRILL_CLUSTER))} style={{ borderBottomColor: color.ink, borderBottomWidth: 1 }} testID="drill-explorer">
            <Text variant="data">{t('incident.explorer')}</Text>
          </Pressable>
        </FactLine>
        <FactLine label={t('drill.fact.pack')}>
          <Text style={{ flexShrink: 1, textAlign: 'right' }} variant="data">{setup.pack.title}</Text>
        </FactLine>
      </View>
    </>
  )
}

function Running({ setup, onAgain }: { setup: DrillSetupResponse; onAgain: () => void }) {
  const router = useRouter()
  const { data, error } = useDrillStatus(setup)
  if (isPollTimeout(error)) {
    return (
      <Frame>
        <ErrorState body={t('drill.error', { msg: t('drill.timeout') })} onRetry={onAgain} retryLabel={t('drill.again')} title={t('drill.title.failed')} />
      </Frame>
    )
  }
  if (isDone(data)) {
    return (
      <Frame
        footer={
          <View style={{ flexDirection: 'row', gap: space[2] }}>
            <View style={{ flex: 1 }}><Button label={t('drill.again')} onPress={onAgain} variant="secondary" /></View>
            <View style={{ flex: 1 }}><Button label={t('drill.done')} onPress={() => router.replace('/(tabs)/shields' as Href)} /></View>
          </View>
        }
      >
        <Result data={data} setup={setup} />
      </Frame>
    )
  }
  const status = data?.status ?? 'running'
  const [s1, s2, s3, s4] = runSteps(status)
  return (
    <Frame>
      <Title>{t(status === 'failed' ? 'drill.title.failed' : 'drill.title.running')}</Title>
      <Steps>
        <Step desc={t('drill.status.running')} n="01" state={s1} title={t('drill.run.running')} />
        <Step desc={t('drill.status.triggered')} n="02" state={s2} title={t('drill.run.triggered')} />
        <Step desc={t('drill.status.executed')} n="03" state={s3} title={t('drill.run.executed')} />
        <Step desc={t('drill.run.phone_desc')} n="04" state={s4} title={t('drill.run.phone')} todoLabel={t('drill.state.waiting')} />
      </Steps>
      <Note>{t('drill.run.note')}</Note>
    </Frame>
  )
}

/** Режим судьи §8.2: setup → Buy + Arm (Guarded Trade) → Start → статус → звонок → Explorer. */
export function DrillScreen() {
  const { account, busy, connect } = useWalletSession()
  const setup = useDrillSetup()
  const start = useDrillStart()
  const s = setup.data
  const net = useNet()
  const { setCluster } = useAppCluster()

  if (s && start.isSuccess) {
    return (
      <Running
        onAgain={() => {
          setup.reset()
          start.reset()
        }}
        setup={s}
      />
    )
  }

  const setupAction =
    net !== 'devnet' ? (
      <Button label={t('drill.switch_devnet')} onPress={() => setCluster('solana:devnet')} small testID="drill-switch-devnet" variant="secondary" />
    ) : !account ? (
      <WalletConnectButton button={<Button disabled={busy} label={t('wallet.connect')} onPress={() => void connect()} small variant="secondary" />} />
    ) : !s ? (
      <Button disabled={setup.isPending} label={t('drill.btn.setup')} onPress={() => setup.mutate(account.address)} small testID="drill-setup" variant="secondary" />
    ) : undefined

  return (
    <Frame footer={<Button disabled={!s || start.isPending} label={t('drill.step.start')} onPress={() => s && start.mutate(s.drillId)} testID="drill-start" />}>
      <Title>{t('drill.title.setup')}</Title>
      <Steps>
        <Step desc={t(s ? 'drill.step.setup_done' : 'drill.step.setup_todo')} n="01" right={setupAction} state={s ? 'done' : 'active'} title={t('drill.step.setup')} />
        <Step desc={t('drill.step.buy_desc', { symbol: s ? `$${s.symbol}` : '$DRILL' })} n="02" state={s ? 'active' : 'todo'} title={t('drill.step.buy')} todoLabel={t('drill.state.locked')} />
        <Step desc={t('drill.step.start_desc')} n="03" state={s ? 'open' : 'todo'} title={t('drill.step.start')} todoLabel={t('drill.state.locked')} />
      </Steps>
      {s ? (
        <>
          <Note>{t('drill.banner', { date: s.pack.incidentDate.slice(0, 10) })}</Note>
          <Note>{t('drill.pack', { title: s.pack.title })}</Note>
          <View style={{ marginTop: space[4] }}>
            <TradeCard guardSupported mint={s.mint} />
          </View>
        </>
      ) : (
        <Note>{t('drill.note')}</Note>
      )}
      {setup.isError || start.isError ? (
        <Text style={{ marginTop: space[4] }} tone="danger" variant="bodySm">{t('drill.error', { msg: formatError(setup.error ?? start.error) })}</Text>
      ) : null}
    </Frame>
  )
}
