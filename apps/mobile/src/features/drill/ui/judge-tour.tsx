import type { DrillResponse, DrillSetupResponse } from '@scry/shared'
import { useEffect } from 'react'
import { Linking, View } from 'react-native'

import { useDrillStatus } from '../data-access/use-drill'
import { type DrillProbe, type JudgeTourState } from '../data-access/use-judge-tour'
import { Step, Steps } from './drill-screen'
import { DRILL_AMOUNT, DRILL_CLUSTER, isPollTimeout } from '../util/drill'
import { formatElapsed, TOUR_ESTIMATE_MIN, type TourAction } from '../util/judge-tour'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { RedPhoneSheet } from '@/features/onboarding/ui/red-phone-sheet'
import { explorerTxUrl } from '@/lib/explorer'
import { formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { FactList, FactRow } from '@/lib/ui/fact-row'
import { Text } from '@/lib/ui/text'
import { space } from '@/lib/ui/tokens'

const LABEL: Record<TourAction, string> = {
  sandbox: 'tour.action.sandbox', connect: 'wallet.connect', switch_devnet: 'drill.switch_devnet', retry_setup: 'tour.action.retry',
  wait_setup: 'drill.btn.setup_busy', buy_arm: 'tour.action.buy_arm', wait_start: 'tour.action.starting', start: 'tour.action.start',
  wait_call: 'tour.action.waiting', again: 'drill.again', result: 'tour.action.result',
}
const WAITING: TourAction[] = ['wait_setup', 'wait_start', 'wait_call']

/** Renders nothing: polls the running drill through the status query the Drill screen uses and reports it up. */
function DrillWatcher({ setup, onProbe }: { setup: DrillSetupResponse; onProbe: (p: DrillProbe) => void }) {
  const { data, error } = useDrillStatus(setup)
  const timeout = isPollTimeout(error)
  useEffect(() => onProbe({ data: data as DrillResponse | undefined, timeout }), [data, timeout, onProbe])
  return null
}

/** Judge Tour: five steps from scan to result with one primary action on the current step. */
export function JudgeTour({ tour }: { tour: JudgeTourState }) {
  const { view, notes, result, elapsedMs, rp } = tour
  const { current, action, states } = view
  const connectButton = (variant: 'primary' | 'secondary', testID: string) => (
    <WalletConnectButton button={<Button disabled={tour.busy} label={t(LABEL.connect)} onPress={() => tour.act('connect')} testID={testID} variant={variant} />} />
  )
  const actionButton = (
    <View style={{ gap: space[2], paddingBottom: space[4], paddingLeft: 36 }}>
      {action === 'connect' ? (
        connectButton('primary', 'judge-tour-action')
      ) : (
        <Button disabled={WAITING.includes(action)} label={t(action === 'wait_call' && tour.notifOff ? 'tour.action.waiting_exit' : LABEL[action])} onPress={() => tour.act(action)} testID="judge-tour-action" />
      )}
      {view.secondary === 'connect' ? connectButton('secondary', 'wallet-connect') : null}
      {view.secondary === 'switch_devnet' ? <Button label={t(LABEL.switch_devnet)} onPress={() => tour.act('switch_devnet')} testID="judge-tour-switch" variant="secondary" /> : null}
      {view.fallback ? <Button label={t('tour.fallback')} onPress={tour.openSandbox} testID="judge-tour-fallback" variant="text" /> : null}
    </View>
  )
  const summary = tour.finished ? (
    <View accessibilityLiveRegion="polite" style={{ marginTop: space[4] }} testID="judge-tour-result">
      {result ? (
        <FactList>
          {result.pullSec === null ? null : <FactRow indent label={t('drill.fact.pull')} value={t('drill.fact.pull_value', { n: result.pullSec })} />}
          {result.exitSec === null ? null : <FactRow indent label={t('tour.result.exit')} value={t('tour.result.exit_value', { n: result.exitSec })} />}
          <FactRow indent label={t('drill.fact.tx')} onPressValue={() => void Linking.openURL(explorerTxUrl(result.executionTx, DRILL_CLUSTER))} testID="judge-tour-explorer" value={t('incident.explorer')} />
          {result.withoutUsd === null ? null : <FactRow label={t('drill.fact.without')} testID="judge-tour-without" tone="caution" value={t('drill.fact.without_value', { from: formatUsd(100, 0), to: formatUsd(result.withoutUsd, 2) })} />}
        </FactList>
      ) : null}
      {result?.recorded ? <Text style={{ marginTop: space[3] }} testID="judge-tour-recorded" tone="inkMuted" variant="bodySm">{t(result.recorded)}</Text> : null}
      <View style={{ gap: space[1], marginTop: space[4] }}>
        {tour.hasSession ? <Button label={t('tour.action.result')} onPress={() => tour.act('result')} testID="judge-tour-action" /> : null}
        <Button label={t('tour.more_posts')} onPress={tour.openSandbox} testID="judge-tour-sandbox" variant="text" />
        <Button label={t('tour.restart')} onPress={tour.restart} testID="judge-tour-restart" variant="text" />
      </View>
    </View>
  ) : null
  return (
    <View testID="judge-tour">
      {tour.watching ? <DrillWatcher onProbe={tour.onProbe} setup={tour.watching} /> : null}
      <Text accessibilityRole={tour.finished ? 'header' : undefined} testID="judge-tour-timer" tone={tour.finished ? 'ink' : 'inkMuted'} variant={tour.finished ? 'heading' : 'data'}>
        {elapsedMs === null ? t('tour.estimate', { min: TOUR_ESTIMATE_MIN }) : tour.finished ? t('tour.done_in', { time: formatElapsed(elapsedMs) }) : t('tour.elapsed', { time: formatElapsed(elapsedMs), min: TOUR_ESTIMATE_MIN })}
      </Text>
      {summary}
      <Steps>
        {states.map((state, i) => (
          <View key={i}>
            <Step desc={notes[i] ?? t(`tour.step.${i + 1}.desc`, { amount: DRILL_AMOUNT.value })} n={`0${i + 1}`} state={state} title={t(`tour.step.${i + 1}.title`)} total={5} />
            {i === 1 && rp.open ? <View style={{ paddingBottom: space[4] }}><RedPhoneSheet after={tour.sheetAfter} onClose={rp.close} onProceed={rp.proceed} request={rp.request} status={rp.status} /></View> : null}
            {i === current && !(i === 1 && rp.open) ? actionButton : null}
          </View>
        ))}
      </Steps>
      {tour.canRestart && !tour.finished ? <Button label={t('tour.restart')} onPress={tour.restart} testID="judge-tour-restart" variant="text" /> : null}
    </View>
  )
}
