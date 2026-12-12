import Constants from 'expo-constants'
import { ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { NetworkBadge } from '@/features/shell/ui/network-badge'
import { BubbleToggle } from '@/features/bubble/ui/bubble-toggle'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { netOfClusterId } from '@/features/cluster/util/net-of'
import { setDevicePrefs } from '@/lib/api/session'
import { t } from '@/lib/i18n'
import { useSensitivity, setSensitivity } from '@/lib/sensitivity'
import { Segmented } from '@/lib/ui/controls'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'
import packageJson from '../../../package.json'
import { DataSection } from './ui/data-section'
import { PermissionsSection } from './ui/permissions-section'
import { Section } from './ui/rows'
import { FactList } from '@/lib/ui/fact-row'
import { SkrStatus } from './ui/skr-status'
import { GeneralSection } from './ui/general-section'

const SENSITIVITIES = ['quiet', 'normal', 'combat'] as const

/** Настройки по макету Settings.dc.html (ADR-0021): сеть, чувствительность, права, пузырь, общие, профиль, данные. Темы нет (A-78). */
export function SettingsFeatureEntry() {
  const appName = Constants.expoConfig?.name ?? 'Mobile'
  const insets = useSafeAreaInsets()
  const { cluster, clusters, setCluster } = useAppCluster()
  const sensitivity = useSensitivity()

  return (
    <ScrollView
      contentContainerStyle={{ paddingBottom: space[6], paddingHorizontal: space[6], paddingTop: insets.top + space[8] }}
      keyboardShouldPersistTaps="handled"
      style={{ backgroundColor: color.bg000, flex: 1 }}
    >
      {/* Своя шапка: PageHeader рисует справа статус с точкой, а в макете справа плашка DEVNET. */}
      <View style={{ alignItems: 'center', flexDirection: 'row', height: 32, justifyContent: 'space-between' }}>
        <Text accessibilityRole="header" variant="title">{t('screen.settings.title')}</Text>
        <NetworkBadge style={{}} />
      </View>

      <Section title={t('network.label')}>
        <Segmented
          label={t('network.label')}
          onChange={setCluster}
          options={clusters.map((c) => ({ value: c.id, label: t(netOfClusterId(c.id) === 'mainnet' ? 'network.mainnet' : 'network.devnet') }))}
          testID="network-switch"
          value={cluster.id}
        />
      </Section>

      <Section title={t('settings.sensitivity')}>
        <Segmented
          label={t('settings.sensitivity')}
          onChange={(s) => { setSensitivity(s); void setDevicePrefs({ sensitivity: s }) }}
          options={SENSITIVITIES.map((s) => ({ value: s, label: t(`guard.sensitivity.${s}`) }))}
          testID="sensitivity-switch"
          value={sensitivity}
        />
        <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t(`settings.sens.${sensitivity}`)}</Text>
      </Section>

      <PermissionsSection />

      <Section title={t('settings.overlay')}>
        <FactList>
          <BubbleToggle />
        </FactList>
      </Section>

      <GeneralSection />
      <SkrStatus />
      <DataSection />

      <Text style={{ marginTop: space[6], textAlign: 'center' }} tone="inkFaint" variant="bodySm">{`${appName} v${packageJson.version}`}</Text>
    </ScrollView>
  )
}
