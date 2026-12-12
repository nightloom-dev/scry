import { ShieldsScreen } from '@/features/guard/ui/shields-screen'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { ShellUiPageHeader } from '@/features/shell/ui/shell-ui-page-header'
import { t } from '@/lib/i18n'

export default function Screen() {
  return (
    <ShellUiPage contentClassName="pt-4">
      <ShellUiPageHeader description={t('screen.shields.desc')} title={t('screen.shields.title')} />
      <ShieldsScreen />
    </ShellUiPage>
  )
}
