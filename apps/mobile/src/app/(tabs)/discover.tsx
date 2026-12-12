import { DiscoverScreen } from '@/features/discover/ui/discover-screen'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'

export default function Screen() {
  return (
    <ShellUiPage contentClassName="pt-4">
      <DiscoverScreen />
    </ShellUiPage>
  )
}
