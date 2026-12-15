import { useRouter } from 'expo-router'
import { Linking, Pressable, View } from 'react-native'

import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { explorerTxUrl } from '@/lib/explorer'
import { ellipsify, formatUsd, formatUtcClock, formatUtcDate } from '@/lib/format'
import { t } from '@/lib/i18n'
import { IncidentStatusBadge } from '@/lib/ui/badge'
import { Button } from '@/lib/ui/button'
import { FactList, FactRow } from '@/lib/ui/fact-row'
import { PriceChart } from '@/lib/ui/price-chart'
import { Screen } from '@/lib/ui/screen'
import { Bone, SkeletonRegion } from '@/lib/ui/skeleton'
import { Text } from '@/lib/ui/text'
import { color, font, space } from '@/lib/ui/tokens'
import { useIncident } from '../data-access/use-incident'
import { chartLabelKey, sortEvents, tPlus, tPlusSec, triggerAt } from '../util/incident'

const Label = ({ children }: { children: string }) => <Text tone="inkFaint" variant="label">{children}</Text>

/** Header, chart box and timeline rows at the loaded sizes; the saved-amount block is left out because only some incidents have it. */
function IncidentSkeleton() {
  return (
    <SkeletonRegion testID="incident-skeleton">
      <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: space[2] }}>
        <Bone h={16} w="45%" />
        <Bone h={24} w={88} />
      </View>
      <View style={{ height: 32, justifyContent: 'center', marginTop: space[3] }}><Bone h={24} w="75%" /></View>
      <View style={{ height: 20, justifyContent: 'center', marginTop: space[2] }}><Bone h={14} w="40%" /></View>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, height: 120, marginTop: space[6] }} />
      <View style={{ height: space[4], justifyContent: 'center', marginTop: space[6] }}><Bone w={72} /></View>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[2] }}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], minHeight: 52 }}>
            <Bone h={14} w={92} />
            <View style={{ flex: 1 }}><Bone h={14} w="60%" /></View>
            <Bone w={32} />
          </View>
        ))}
      </View>
    </SkeletonRegion>
  )
}

export function IncidentScreen({ id }: { id: string }) {
  const { data, isLoading } = useIncident(id)
  const router = useRouter()
  const back = t('screen.incident.title')
  if (isLoading) return <Screen back={back} testID="incident-screen"><IncidentSkeleton /></Screen>
  if (!data) return <Screen back={back} testID="incident-screen"><Text style={{ marginTop: space[6] }} tone="inkMuted" variant="bodySm">{t('incident.error')}</Text></Screen>

  const events = sortEvents(data.events)
  const trigger = triggerAt(events)
  const open = (sig: string) => () => void Linking.openURL(explorerTxUrl(sig, data.cluster))
  const who = [data.symbol ? `$${data.symbol}` : null, ellipsify(data.mint), data.drill ? t('incident.drill') : null].filter(Boolean).join(' · ')
  return (
    <Screen back={back} testID="incident-screen">
      <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: space[2] }}>
        <Text style={{ flexShrink: 1 }} tone="inkMuted" variant="data">{who}</Text>
        <IncidentStatusBadge status={data.status} />
      </View>
      <Text accessibilityRole="header" style={{ marginTop: space[3] }} variant="title">{t(data.headline)}</Text>
      <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">
        {t(`incident.status.${data.status}`)}
        {data.call ? ` · ${t(`incident.call.${data.call}`)}` : ''}
      </Text>

      {data.savedUsd !== null ? (
        <View accessible accessibilityLabel={t('incident.saved_a11y', { amount: formatUsd(data.savedUsd) })} style={{ marginTop: space[6] }}>
          <Label>{t('incident.saved_label')}</Label>
          <Text adjustsFontSizeToFit numberOfLines={1} style={{ marginTop: space[1] }} variant="score">{formatUsd(data.savedUsd)}</Text>
          <Text style={{ marginTop: space[1] }} tone="inkFaint" variant="bodySm">{t('incident.saved_vs')}</Text>
          <View style={{ marginTop: space[2] }}>
            <ComputedBySCRY />
          </View>
        </View>
      ) : null}

      <View style={{ marginTop: space[6] }}>
        <PriceChart chart={data.chart} label={t(chartLabelKey(data))} />
      </View>

      <View style={{ alignItems: 'center', flexDirection: 'row', height: space[4], justifyContent: 'space-between', marginTop: space[6] }}>
        <Label>{t('incident.timeline')}</Label>
        {events[0] ? <Label>{`${formatUtcDate(events[0].at)} · UTC`}</Label> : null}
      </View>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[2] }}>
        {events.map((e, i) => (
          <Pressable
            accessibilityRole={e.tx ? 'link' : undefined}
            key={`${e.at}-${i}`}
            onPress={e.tx ? open(e.tx) : undefined}
            style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], minHeight: 52, paddingVertical: space[1] }}
          >
            <Text style={{ width: 92 }} tone="inkMuted" variant="data">{formatUtcClock(e.at, true)}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: font.semibold }} variant="bodySm">{t(e.text)}</Text>
              {e.tx ? <Text numberOfLines={1} style={{ fontFamily: font.monoRegular, fontSize: 12, lineHeight: space[4] }} tone="inkFaint">{`${t('incident.explorer')} · ${ellipsify(e.tx)}`}</Text> : null}
            </View>
            <Text accessibilityLabel={trigger ? t('incident.t_plus_a11y', { sec: tPlusSec(e.at, trigger) }) : undefined} tone="inkMuted" variant="label">{trigger ? tPlus(e.at, trigger) : ''}</Text>
          </Pressable>
        ))}
      </View>

      {data.status === 'manual_needed' ? (
        <View style={{ marginTop: space[6] }}>
          <Button label={t('incident.exit_now')} onPress={() => router.push({ pathname: '/exit', params: { incident: data.id, pct: '100' } })} testID="incident-exit-now" />
        </View>
      ) : null}

      {data.executionTx ? (
        <>
          <View style={{ height: space[4], justifyContent: 'center', marginTop: space[6] }}>
            <Label>{t('incident.tx')}</Label>
          </View>
          <View style={{ marginTop: space[2] }}>
            <FactList>
              <FactRow label={t('incident.exit_tx')} onPressValue={open(data.executionTx)} value={ellipsify(data.executionTx)} />
            </FactList>
          </View>
          <View style={{ marginTop: space[6] }}>
            <Button label={t('incident.explorer')} onPress={open(data.executionTx)} testID="incident-explorer" variant="secondary" />
          </View>
        </>
      ) : null}
      <View style={{ marginTop: space[4] }}>
        <CoinGeckoAttribution variant="footer" />
      </View>
    </Screen>
  )
}
