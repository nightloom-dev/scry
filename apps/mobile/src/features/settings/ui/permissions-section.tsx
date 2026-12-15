import { useState } from 'react'
import { Platform, Pressable, View } from 'react-native'

import { useRedPhoneGate } from '@/features/onboarding/data-access/use-red-phone-gate'
import { RedPhoneSheet } from '@/features/onboarding/ui/red-phone-sheet'
import { PERMISSION_ORDER, permissionUiState, tileState, type PermissionUiState } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'
import { Glyph } from '@/lib/ui/badge'
import { Icon } from '@/lib/ui/icons'
import { Bone, SkeletonRegion } from '@/lib/ui/skeleton'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'
import { ScryNative } from '../../../../modules/scry-native'
import { Section } from './rows'
import { FactList } from '@/lib/ui/fact-row'

const LABEL = { granted: 'settings.perm.allowed', needs_action: 'settings.perm.off', unavailable: 'settings.perm.na' } as const

function Status({ ui }: { ui: PermissionUiState }) {
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
      {ui === 'granted' ? <Icon name="check" size={16} /> : null}
      {ui === 'needs_action' ? <Glyph shape="triangle" tone="caution" /> : null}
      <Text tone={ui === 'needs_action' ? 'caution' : ui === 'granted' ? 'ink' : 'inkFaint'} variant="label">{t(LABEL[ui])}</Text>
    </View>
  )
}

/** Permissions: a row is a name + a status; tapping a disabled one requests the permission (like "Grant" in onboarding). Test call rings a test Red Phone call. */
export function PermissionsSection() {
  const { status, request, open, gate, close, proceed } = useRedPhoneGate()
  const [failed, setFailed] = useState(false)
  const tile = tileState(status?.tile, Number(Platform.Version))
  const testCall = () => {
    setFailed(false)
    gate(() => ScryNative.alarm.test().catch(() => setFailed(true)))
  }
  return (
    <Section
      right={
        <Pressable accessibilityRole="button" onPress={testCall} hitSlop={{ top: 16, bottom: 16, left: 8, right: 8 }} style={{ justifyContent: 'center' }} testID="settings-test-call">
          <Text variant="label">{t('onboarding.test_call')}</Text>
        </Pressable>
      }
      testID="permissions-list"
      title={t('permissions.title')}
    >
      {open ? <RedPhoneSheet onClose={close} onProceed={proceed} request={request} status={status} /> : null}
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
                style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], minHeight: 48, justifyContent: 'space-between' }}
                testID={ui === 'needs_action' ? `permission-${kind}-grant` : `permission-${kind}`}
              >
                <Text numberOfLines={1} style={{ flexShrink: 1 }} variant="bodySm">{t(`permissions.${kind}.title`)}</Text>
                <Status ui={ui} />
              </Pressable>
            )
          })}
          <Pressable
            accessibilityRole="button"
            disabled={tile !== 'allow'}
            onPress={() => void request('tile')}
            style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], minHeight: 48, justifyContent: 'space-between' }}
            testID={tile === 'allow' ? 'permission-tile-grant' : 'permission-tile'}
          >
            <Text numberOfLines={1} style={{ flexShrink: 1 }} variant="bodySm">{t('permissions.tile')}</Text>
            {tile === 'manual' ? <Text tone="inkFaint" variant="label">{t('onboarding.perm.state.manual')}</Text> : <Status ui={tile === 'granted' ? 'granted' : 'needs_action'} />}
          </Pressable>
          {tile === 'manual' ? <Text tone="inkFaint" variant="bodySm">{t('permissions.tile.manual')}</Text> : null}
        </FactList>
      ) : (
        <SkeletonRegion testID="permissions-loading">
          <FactList>
            {[...PERMISSION_ORDER, 'tile'].map((kind) => (
              <View key={kind} style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], minHeight: 48, justifyContent: 'space-between' }}>
                <Bone h={14} w="45%" />
                <Bone h={14} w={56} />
              </View>
            ))}
          </FactList>
        </SkeletonRegion>
      )}
    </Section>
  )
}
