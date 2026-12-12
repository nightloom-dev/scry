import { useState } from 'react'
import { Platform, Pressable, View } from 'react-native'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { OnboardingFrame, StepHeader } from '@/features/onboarding/ui/onboarding-frame'
import { PERMISSION_GROUP, PERMISSION_ORDER, permissionRows, tileState, type PermRowState } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Icon } from '@/lib/ui/icons'
import { BlinkDot } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'
import { ScryNative, type PermissionKind } from '../../../../modules/scry-native'

/** Плитка быстрых настроек — в списке последней строкой (макет: «из 7»); запрос — системный диалог на API 33+, ниже — вручную. */
const TOTAL = PERMISSION_ORDER.length + 1

function StateMark({ state }: { state: PermRowState | 'manual' | 'allow' }) {
  const label = state === 'granted' ? t('permissions.granted') : state === 'allow' ? t('onboarding.perm.allow') : t(`onboarding.perm.state.${state}`)
  const strong = state === 'granted' || state === 'now' || state === 'allow'
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
      {state === 'granted' ? <Icon name="check" size={16} /> : null}
      {state === 'now' ? <BlinkDot /> : null}
      <Text tone={strong ? 'ink' : 'inkFaint'} variant="label">{label}</Text>
    </View>
  )
}

function Row({ kind, label, state }: { kind: string; label: string; state: PermRowState | 'manual' | 'allow' }) {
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
  const tile = status ? tileState(status.tile, Number(Platform.Version)) : 'manual'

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
            <Text style={{ marginTop: space[2] }} variant="heading">{t(`permissions.${current.kind}.title`)}</Text>
            <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t(`permissions.${current.kind}.desc`)}</Text>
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
          <Text tone="inkMuted" variant="bodySm">{t(rows.some((r) => r.state === 'skipped') ? 'onboarding.perm.skipped_all' : 'onboarding.perm.done')}</Text>
        ) : null}
      </View>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[4] }} testID="permissions-list">
        {rows.map((r) => (
          <Row key={r.kind} kind={r.kind} label={t(`permissions.${r.kind}.title`)} state={r.state} />
        ))}
        <Pressable accessibilityRole="button" disabled={tile !== 'allow'} onPress={() => void request('tile')}>
          <Row kind="tile" label={t('permissions.tile')} state={tile} />
        </Pressable>
        {tile === 'manual' ? <Text style={{ paddingBottom: space[2] }} tone="inkFaint" variant="bodySm">{t('permissions.tile.manual')}</Text> : null}
      </View>
    </OnboardingFrame>
  )
}
