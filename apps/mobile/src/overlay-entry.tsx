import './global.css'

import { AppRegistry } from 'react-native'

import { AppProviders } from '@/features/core/data-access/app-providers'
import { OverlayRoot } from '@/features/overlay/ui/overlay-root'

/** Корень OverlayActivity (§4.5): те же провайдеры, что у MainActivity, прозрачный фон. */
function ScryOverlay() {
  return (
    <AppProviders overlay>
      <OverlayRoot />
    </AppProviders>
  )
}

AppRegistry.registerComponent('ScryOverlay', () => ScryOverlay)
