import { View } from 'react-native'

import { usePermissions } from '@/features/onboarding/data-access/use-permissions'
import { OnboardingFrame, StepHeader } from '@/features/onboarding/ui/onboarding-frame'
import { permissionUiState } from '@/features/onboarding/util/onboarding'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Icon } from '@/lib/ui/icons'
import { Bone, SkeletonRegion } from '@/lib/ui/skeleton'
import { Text } from '@/lib/ui/text'
import { color, radius, space } from '@/lib/ui/tokens'

/**
 * Step 3 asks only for notifications; the rest is requested when needed (Red Phone on the first Arm/Test call,
 * assistant and bubble in Settings). Ends with "Try it": select text -> Scan with SCRY.
 */
export function StepPermissions({ onFinish }: { onFinish: () => void }) {
  const { status, request } = usePermissions()
  const ui = permissionUiState(status?.notifications)
  return (
    <OnboardingFrame footer={<Button label={t('onboarding.done')} onPress={onFinish} testID="onboarding-next" />} header={<StepHeader step={3} />}>
      <Text accessibilityRole="header" style={{ marginTop: space[6] }} variant="title">{t('onboarding.step3.title')}</Text>
      <View style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, marginTop: space[6], padding: 20 }} testID="permission-card">
        <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text variant="heading">{t('permissions.notifications.title')}</Text>
          {!status ? <SkeletonRegion><Bone h={12} w={56} /></SkeletonRegion> : ui === 'granted' ? <Icon name="check" size={16} /> : <Text tone="inkFaint" variant="label">{t('onboarding.perm.optional')}</Text>}
        </View>
        <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t('permissions.notifications.desc')}</Text>
        {!status ? (
          <View style={{ marginTop: space[4] }}><SkeletonRegion><Bone h={48} w="100%" /></SkeletonRegion></View>
        ) : ui === 'needs_action' ? (
          <View style={{ marginTop: space[4] }}>
            <Button label={t('onboarding.perm.allow')} onPress={() => void request('notifications')} testID="permission-notifications-grant" />
          </View>
        ) : null}
      </View>
      <Text style={{ marginTop: space[3] }} tone="inkFaint" variant="bodySm">{t('onboarding.step3.later')}</Text>
      <View style={{ borderColor: color.lineStrong, borderRadius: radius.md, borderWidth: 1, marginTop: space[6], padding: 20 }} testID="onboarding-try-it">
        <Text tone="inkFaint" variant="label">{t('onboarding.try_it')}</Text>
        <Text style={{ marginTop: space[2] }} variant="heading">{t('onboarding.step3.try')}</Text>
        <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t('onboarding.step3.try_desc')}</Text>
      </View>
    </OnboardingFrame>
  )
}
