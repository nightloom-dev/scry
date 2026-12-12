import { useState } from 'react'
import { ActivityIndicator, Pressable, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { PERMISSION_ORDER, permissionUiState, type PermissionUiState } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'
import { Glyph } from '@/lib/ui/badge'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'
import { ScryNative } from '../../../../modules/scry-native'
import { Section } from './rows'
import { FactList } from '@/lib/ui/fact-row'

const LABEL = { granted: 'settings.perm.allowed', needs_action: 'settings.perm.off', unavailable: 'settings.perm.na' } as const

function Status({ ui }: { ui: PermissionUiState }) {
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
      {ui === 'granted' ? (
        <Svg accessibilityElementsHidden fill="none" height={16} importantForAccessibility="no-hide-descendants" stroke={color.ink} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} viewBox="0 0 20 20" width={16}>
          <Path d="M4 10.5l4 4 8-9" />
        </Svg>
      ) : null}
      {ui === 'needs_action' ? <Glyph shape="triangle" tone="caution" /> : null}
      <Text tone={ui === 'needs_action' ? 'caution' : ui === 'granted' ? 'ink' : 'inkFaint'} variant="label">{t(LABEL[ui])}</Text>
    </View>
  )
}

/** Права §4.12: строка = название + статус; нажатие на выключенное просит право (как «Выдать» в онбординге). Test call — тестовый звонок Red Phone. */
export function PermissionsSection() {
  const { status, request } = usePermissions()
  const [failed, setFailed] = useState(false)
  const testCall = () => {
    setFailed(false)
    ScryNative.alarm.test().catch(() => setFailed(true))
  }
  return (
    <Section
      right={
        <Pressable accessibilityRole="button" onPress={testCall} style={{ height: 44, justifyContent: 'center' }} testID="settings-test-call">
          <Text variant="label">{t('onboarding.test_call')}</Text>
        </Pressable>
      }
      testID="permissions-list"
      title={t('permissions.title')}
    >
      {failed ? <Text accessibilityLiveRegion="polite" testID="settings-test-call-failed" tone="danger" variant="bodySm">{t('onboarding.test_call_failed')}</Text> : null}
      {status ? (
        <FactList>
          {PERMISSION_ORDER.map((kind) => {
            const ui = permissionUiState(status[kind])
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: ui !== 'needs_action' }}
                disabled={ui !== 'needs_action'}
                key={kind}
                onPress={() => void request(kind)}
                style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], height: 44, justifyContent: 'space-between' }}
                testID={ui === 'needs_action' ? `permission-${kind}-grant` : `permission-${kind}`}
              >
                <Text numberOfLines={1} style={{ flexShrink: 1 }} variant="bodySm">{t(`permissions.${kind}.title`)}</Text>
                <Status ui={ui} />
              </Pressable>
            )
          })}
        </FactList>
      ) : (
        <ActivityIndicator color={color.inkFaint} testID="permissions-loading" />
      )}
    </Section>
  )
}
