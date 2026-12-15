import { View } from 'react-native'

import { CoinGeckoAttribution } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { space } from '@/lib/ui/tokens'

/** Bottom of the compact sheet card (SheetTicker, SheetWallet): attribution on the left, "Full X-Ray" on the right expands the full card. */
export function SheetFooter({ onFull }: { onFull?: () => void }) {
  return (
    <View style={{ alignItems: 'center', columnGap: space[4], flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
      <CoinGeckoAttribution variant="footer" />
      {onFull ? <Button label={t('sheet.full_xray')} onPress={onFull} testID="sheet-full-xray" variant="text" /> : null}
    </View>
  )
}
