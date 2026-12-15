import { useRouter, type Href } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Keyboard, Pressable, TextInput, View } from 'react-native'

import { resolveText } from '@/features/overlay/data-access/use-overlay-resolve'
import { scanOf, targetOfScan, type Decision, type Target } from '@/features/overlay/util/overlay-flow'
import { Body, ChooseBody, MessageBody } from '@/features/overlay/ui/sheet-states'
import { sheetKind } from '@/features/overlay/util/sheet-state'
import { ModeCards } from '@/features/onboarding/ui/mode-card'
import { normalizeEntityText } from '@/features/onboarding/util/onboarding'
import { ellipsify } from '@/lib/format'
import { shortAgo, t } from '@/lib/i18n'
import { recordScan, useRecentScans, type RecentScan } from '@/lib/recent-scans'
import { Button } from '@/lib/ui/button'
import { Icon } from '@/lib/ui/icons'
import { EmptyState, ErrorState } from '@/lib/ui/states'
import { TabPage } from '@/lib/ui/tab-page'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'
import { targetRoute } from '../util/scan'

/** idle: nothing sent; loading: resolving; settled: an answer (decision) or a failure (error), and sheetKind picks the view, as in the sheet. */
type State = { name: 'idle' } | { name: 'loading' } | { name: 'settled'; text: string; decision?: Decision; error?: unknown }

const MAX_SHOWN = 5

const title = (s: RecentScan) => (s.kind === 'token' ? (s.symbol ? `$${s.symbol}` : (s.name ?? ellipsify(s.id))) : s.kind === 'ticker' ? `$${s.id}` : s.kind === 'wallet' ? ellipsify(s.id) : s.id)

function RecentRow({ scan, onPress }: { scan: RecentScan; onPress: () => void }) {
  const kind = t(`overlay.target.${scan.kind}`)
  const labelled = scan.kind === 'token' && !!(scan.symbol || scan.name)
  const ago = shortAgo(Math.max(0, (Date.now() - scan.at) / 1000))
  const sub = [kind, labelled ? ellipsify(scan.id) : null, ago].filter(Boolean).join(' · ')
  return (
    <Pressable
      accessibilityLabel={`${title(scan)}, ${sub}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({ alignItems: 'center', backgroundColor: pressed ? color.bg100 : 'transparent', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], minHeight: 56 })}
      testID="scan-recent"
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: font.semibold }}>{title(scan)}</Text>
        <Text numberOfLines={1} tone="inkMuted" variant="data">{sub}</Text>
      </View>
      <Icon name="chevron" size={16} tone="inkFaint" />
    </Pressable>
  )
}

/** Scan tab, the app home: paste an address or ticker (resolved as in the sheet), recent scans, entries to Sandbox and Drill. */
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
    Keyboard.dismiss()
    setState({ name: 'loading' })
    resolveText(normalizeEntityText(value)).then(
      (decision) => {
        if (decision.kind === 'open') {
          setState({ name: 'idle' })
          setText('')
          open(decision.target)
        } else setState({ name: 'settled', text: value, decision })
      },
      (error: unknown) => setState({ name: 'settled', text: value, error: error ?? new Error('resolve') }),
    )
  }

  // The same states and texts as the sheet (overlay-root): offline, failed/_unavailable, not found, tx link.
  const decision = state.name === 'settled' ? state.decision : undefined
  const kind = state.name === 'settled' ? sheetKind({ payload: { text: state.text }, decision, error: state.error, hasFrame: false }) : null
  const hint = decision?.kind === 'empty' && decision.hint ? t(decision.hint) : undefined
  let result: ReactNode = null
  if (decision && (kind === 'choose' || kind === 'tx') && decision.kind === 'choose') {
    const tx = kind === 'tx'
    result = <ChooseBody body={tx ? t('overlay.tx.body') : undefined} onPick={open} targets={decision.targets} title={tx && decision.hint ? t(decision.hint) : t('overlay.found.title', { count: decision.targets.length })} />
  } else if (kind === 'empty') {
    result = (
      <Body>
        <Text style={{ fontFamily: font.semibold }} testID="scan-nothing">{t('overlay.empty.title')}</Text>
        <Text style={{ marginTop: space[1] }} tone="inkMuted" variant="bodySm">{hint ?? t('overlay.empty.hint')}</Text>
      </Body>
    )
  } else if (kind === 'notfound') {
    result = <MessageBody action={{ label: t('overlay.notfound.retry'), onPress: submit, testID: 'scan-retry' }} body={t('overlay.notfound.body')} title={hint ?? t('overlay.unknown_token')} />
  } else if (kind === 'offline') {
    result = <MessageBody action={{ label: t('ui.try_again'), onPress: submit, testID: 'scan-retry' }} body={t('overlay.offline.body')} title={t('overlay.offline.title')} />
  } else if (kind === 'error') {
    result = <View style={{ paddingHorizontal: space[6], paddingTop: 20 }}><ErrorState body={t('overlay.error.body')} onRetry={submit} testID="scan-error" title={hint ?? t('scan.error')} /></View>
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
        <Button disabled={!value} label={t('scan.go')} loading={state.name === 'loading'} onPress={submit} testID="scan-go" />
      </View>

      <View accessibilityLiveRegion="polite" style={{ marginHorizontal: -space[6] }} testID="scan-result">{result}</View>

      <Text accessibilityRole="header" style={{ marginTop: space[6] }} tone="inkFaint" variant="label">{t('scan.recent')}</Text>
      {recent.length ? (
        <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[2] }}>
          {recent.slice(0, MAX_SHOWN).map((s) => <RecentRow key={`${s.kind}:${s.id}`} onPress={() => open(targetOfScan(s))} scan={s} />)}
        </View>
      ) : (
        <EmptyState body={t('scan.empty_body')} testID="scan-empty" title={t('scan.empty_title')} />
      )}

      <Pressable
        accessibilityLabel={t('scan.judge_a11y')}
        accessibilityRole="button"
        onPress={() => router.push('/judge' as Href)}
        style={({ pressed }) => ({ alignItems: 'center', backgroundColor: pressed ? color.bg100 : 'transparent', flexDirection: 'row', justifyContent: 'space-between', marginTop: space[6], minHeight: 48 })}
        testID="scan-judge"
      >
        <Text tone="inkMuted" variant="label">{t('onboarding.judge')}</Text>
        <Icon name="chevron" size={16} tone="inkMuted" />
      </Pressable>
      <ModeCards compact prefix="scan" />
    </TabPage>
  )
}
