import { useRouter, type Href } from 'expo-router'
import { useState } from 'react'
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native'

import { resolveText } from '@/features/overlay/data-access/use-overlay-resolve'
import { scanOf, targetOfScan, type Decision, type Target } from '@/features/overlay/util/overlay-flow'
import { ChooseBody } from '@/features/overlay/ui/sheet-states'
import { ModeCard } from '@/features/onboarding/ui/judge-screen'
import { normalizeEntityText } from '@/features/onboarding/util/onboarding'
import { ellipsify } from '@/lib/format'
import { t } from '@/lib/i18n'
import { recordScan, useRecentScans, type RecentScan } from '@/lib/recent-scans'
import { Button } from '@/lib/ui/button'
import { Icon } from '@/lib/ui/icons'
import { EmptyState, ErrorState } from '@/lib/ui/states'
import { TabPage } from '@/lib/ui/tab-page'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'
import { targetRoute } from '../util/scan'

type State = { name: 'idle' } | { name: 'loading' } | { name: 'error' } | { name: 'done'; decision: Decision }

const title = (s: RecentScan) => (s.kind === 'token' ? (s.symbol ? `$${s.symbol}` : (s.name ?? ellipsify(s.id, 4))) : s.kind === 'ticker' ? `$${s.id}` : s.kind === 'wallet' ? ellipsify(s.id, 4) : s.id)

function RecentRow({ scan, onPress }: { scan: RecentScan; onPress: () => void }) {
  const kind = t(`overlay.target.${scan.kind}`)
  return (
    <Pressable
      accessibilityLabel={`${title(scan)}, ${kind}`}
      accessibilityRole="button"
      onPress={onPress}
      style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], minHeight: 56 }}
      testID="scan-recent"
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: font.semibold }}>{title(scan)}</Text>
        <Text numberOfLines={1} tone="inkMuted" variant="data">{scan.kind === 'token' || scan.kind === 'wallet' ? `${kind} · ${ellipsify(scan.id, 4)}` : kind}</Text>
      </View>
      <Icon name="chevron" size={16} tone="inkFaint" />
    </Pressable>
  )
}

/** Вкладка Scan — дом приложения: вставить адрес/тикер (резолв как в шторке), недавние сканы, входы в Sandbox и Drill. */
export function ScanScreen() {
  const router = useRouter()
  const recent = useRecentScans()
  const [text, setText] = useState('')
  const [state, setState] = useState<State>({ name: 'idle' })
  const value = text.trim()

  const open = (x: Target) => {
    recordScan(scanOf(x))
    router.push(targetRoute(x) as Href)
  }
  const submit = () => {
    if (!value || state.name === 'loading') return
    setState({ name: 'loading' })
    resolveText(normalizeEntityText(value)).then(
      (decision) => {
        if (decision.kind === 'open') {
          setState({ name: 'idle' })
          setText('')
          open(decision.target)
        } else setState({ name: 'done', decision })
      },
      () => setState({ name: 'error' }),
    )
  }

  return (
    <TabPage title={t('screen.scan.title')}>
      <Text style={{ marginTop: space[2] }} tone="inkFaint" variant="label">{t('scan.input_label')}</Text>
      <TextInput
        accessibilityLabel={t('scan.input_label')}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(x) => { setText(x); if (state.name !== 'loading') setState({ name: 'idle' }) }}
        onSubmitEditing={submit}
        placeholder={t('scan.placeholder')}
        placeholderTextColor={color.inkFaint}
        returnKeyType="go"
        style={{ borderColor: color.lineStrong, borderRadius: radius.md, borderWidth: 1, color: color.ink, fontFamily: font.monoRegular, fontSize: 16, height: 48, marginTop: space[2], paddingHorizontal: space[4] }}
        testID="scan-input"
        value={text}
      />
      <View style={{ marginTop: space[2] }}>
        <Button disabled={!value || state.name === 'loading'} label={t('scan.go')} onPress={submit} testID="scan-go" />
      </View>

      {state.name === 'loading' ? <ActivityIndicator color={color.inkMuted} style={{ marginTop: space[4] }} testID="scan-loading" /> : null}
      {state.name === 'error' ? <View style={{ marginTop: space[4] }}><ErrorState body={t('overlay.error.body')} onRetry={submit} testID="scan-error" title={t('overlay.error')} /></View> : null}
      {state.name === 'done' && state.decision.kind === 'choose' ? (
        <View style={{ marginHorizontal: -space[6] }} testID="scan-choose">
          <ChooseBody onPick={open} targets={state.decision.targets} title={t('overlay.found.title', { count: state.decision.targets.length })} />
        </View>
      ) : null}
      {state.name === 'done' && state.decision.kind === 'empty' ? (
        <View style={{ marginTop: space[4] }} testID="scan-nothing">
          <Text style={{ fontFamily: font.semibold }}>{t('overlay.empty.title')}</Text>
          <Text style={{ marginTop: space[1] }} tone="inkMuted" variant="bodySm">{state.decision.hint ? t(state.decision.hint) : t('overlay.empty.hint')}</Text>
        </View>
      ) : null}

      <Text style={{ marginTop: space[6] }} tone="inkFaint" variant="label">{t('scan.recent')}</Text>
      {recent.length ? (
        <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[2] }}>
          {recent.map((s) => <RecentRow key={`${s.kind}:${s.id}`} onPress={() => open(targetOfScan(s))} scan={s} />)}
        </View>
      ) : (
        <EmptyState body={t('scan.empty_body')} testID="scan-empty" title={t('scan.empty_title')} />
      )}

      <View style={{ gap: space[3], marginTop: space[6] }}>
        <ModeCard compact n="sandbox" onPress={() => router.push('/sandbox' as Href)} testID="scan-sandbox" />
        <ModeCard compact n="drill" onPress={() => router.push('/drill' as Href)} testID="scan-drill" />
      </View>
    </TabPage>
  )
}
