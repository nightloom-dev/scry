import { HistoryScreen } from '@/features/history/ui/history-screen'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'

export default function Screen() {
  return (
    <ShellUiPage contentClassName="pt-4">
      <HistoryScreen />
    </ShellUiPage>
  )
}
