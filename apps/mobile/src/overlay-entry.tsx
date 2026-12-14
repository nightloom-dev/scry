import { AppRegistry } from 'react-native'

import { AppProviders } from '@/features/core/data-access/app-providers'
import { OverlayRoot } from '@/features/overlay/ui/overlay-root'

/** Root of OverlayActivity: the same providers as MainActivity, transparent background. */
function ScryOverlay() {
  return (
    <AppProviders overlay>
      <OverlayRoot />
    </AppProviders>
  )
}

AppRegistry.registerComponent('ScryOverlay', () => ScryOverlay)
