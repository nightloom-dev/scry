import { Stack, useLocalSearchParams } from 'expo-router'
import { Text } from 'react-native'

import { t } from '@/lib/i18n'
import { ShellUiPage } from './shell-ui-page'
import { ShellUiPageHeader } from './shell-ui-page-header'

/** Заглушка маршрута §4.5: заголовок и описание из en.ts по ключам screen.<id>.title/desc. */
export function ShellUiStub({ id }: { id: string }) {
  const params = useLocalSearchParams()
  const args = Object.entries(params)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(' ')
  return (
    <ShellUiPage contentClassName="pt-4">
      <Stack.Screen options={{ title: t(`screen.${id}.title`) }} />
      <ShellUiPageHeader description={t(`screen.${id}.desc`)} title={t(`screen.${id}.title`)} />
      {args ? <Text className="text-muted">{args}</Text> : null}
      <Text className="text-muted">{t('stub.coming')}</Text>
    </ShellUiPage>
  )
}
