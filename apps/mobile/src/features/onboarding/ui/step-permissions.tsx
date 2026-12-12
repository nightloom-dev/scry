import { useState } from 'react'
import { View } from 'react-native'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { OnboardingFrame, StepHeader } from '@/features/onboarding/ui/onboarding-frame'
import { PERMISSION_GROUP, PERMISSION_ORDER, permissionRows, type PermRowState } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Icon } from '@/lib/ui/icons'
import { Blink } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'
import { ScryNative, type PermissionKind } from '../../../../modules/scry-native'

/** Плитка быстрых настроек — системная: из приложения не запрашивается, в списке последней строкой (макет: «из 7»). */
const TOTAL = PERMISSION_ORDER.length + 1

function StateMark({ state }: { state: PermRowState | 'manual' }) {
  const label = t(`onboarding.perm.state.${state === 'granted' ? 'allowed' : state}`)
  const strong = state === 'granted' || state === 'now'
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
      {state === 'granted' ? <Icon name="check" size={16} /> : null}
      {state === 'now' ? (
        <Blink>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ backgroundColor: color.ink, height: 6, width: 6 }} />
        </Blink>
      ) : null}
      <Text tone={strong ? 'ink' : 'inkFaint'} variant="label">{label}</Text>
    </View>
  )
}

function Row({ kind, label, state }: { kind: string; label: string; state: PermRowState | 'manual' }) {
  return (
    <View style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', height: 40, justifyContent: 'space-between' }} testID={`permission-${kind}`}>
      <Text tone={state === 'granted' || state === 'now' ? 'ink' : 'inkMuted'} variant="bodySm">{label}</Text>
      <StateMark state={state} />
    </View>
  )
}

/** Шаг 3 (макет Permissions): карточка текущего права с Skip/Allow, ниже список всех прав с их состоянием. */
export function StepPermissions({ onFinish }: { onFinish: () => void }) {
  const { status, request } = usePermissions()
  const [skipped, setSkipped] = useState<ReadonlySet<PermissionKind>>(new Set())
  const [callFailed, setCallFailed] = useState(false)
  const { rows, current } = permissionRows(status, skipped)

  const testCall = () => {
    setCallFailed(false)
    ScryNative.alarm.test().catch(() => setCallFailed(true))
  }

  return (
    <OnboardingFrame
      footer={
        <View>
          {callFailed ? <Text style={{ marginBottom: space[2] }} tone="danger" variant="bodySm">{t('onboarding.test_call_failed')}</Text> : null}
          <View style={{ flexDirection: 'row', gap: space[2] }}>
            <View style={{ flex: 1 }}>
              <Button label={t('onboarding.test_call')} onPress={testCall} testID="onboarding-test-call" variant="secondary" />
            </View>
            <View style={{ flex: 1 }}>
              <Button label={t('onboarding.done')} onPress={onFinish} testID="onboarding-next" />
            </View>
          </View>
        </View>
      }
      header={<StepHeader step={3} />}
    >
      <Text accessibilityRole="header" style={{ marginTop: space[6] }} variant="title">{t('onboarding.step3.title')}</Text>
      <View style={{ marginTop: 20 }}>
        {current ? (
          <View style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, padding: 20 }} testID="permission-card">
            <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text tone="inkMuted" variant="label">{t('onboarding.perm.progress', { group: t(`onboarding.perm.group.${PERMISSION_GROUP[current.kind]}`), n: current.n, total: TOTAL })}</Text>
              <Text tone="inkFaint" variant="label">{t('onboarding.perm.optional')}</Text>
            </View>
            <Text style={{ marginTop: space[2] }} variant="heading">{t(`onboarding.perm.${current.kind}.title`)}</Text>
            <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t(`onboarding.perm.${current.kind}.desc`)}</Text>
            <View style={{ flexDirection: 'row', gap: space[2], marginTop: space[4] }}>
              <View style={{ flex: 1 }}>
                <Button label={t('onboarding.skip')} onPress={() => setSkipped(new Set(skipped).add(current.kind))} testID={`permission-${current.kind}-skip`} variant="secondary" />
              </View>
              <View style={{ flex: 1 }}>
                <Button label={t('onboarding.perm.allow')} onPress={() => void request(current.kind)} testID={`permission-${current.kind}-grant`} />
              </View>
            </View>
          </View>
        ) : status ? (
          <Text tone="inkMuted" variant="bodySm">{t('onboarding.perm.done')}</Text>
        ) : null}
      </View>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[4] }} testID="permissions-list">
        {rows.map((r) => (
          <Row key={r.kind} kind={r.kind} label={t(`onboarding.perm.${r.kind}.title`)} state={r.state} />
        ))}
        <Row kind="tile" label={t('onboarding.perm.tile')} state="manual" />
      </View>
    </OnboardingFrame>
  )
}
