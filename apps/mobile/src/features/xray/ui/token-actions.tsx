import type { Verdict, XrayTokenResponse } from '@scry/shared'
import { useState } from 'react'
import { View } from 'react-native'

import { PinButton } from '@/features/bubble/ui/pin-button'
import { SaveReceiptButton } from '@/features/receipt/ui/save-receipt-button'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'
import { ShareCardButton } from './share-card'

type Notice = { text: string; danger: boolean }

type Props = {
  mint: string
  token: XrayTokenResponse['token']
  verdict: Verdict
  receiptUrl?: string
  armed: boolean
  /** Оригинал клона (§4.6 п.4) и переход на него. */
  original?: string | null
  onOpenToken?: (mint: string) => void
  onArm?: () => void
  /** arm: открыть сделку сразу с Escape Hatch (Buy + Arm). */
  onTrade?: (arm: boolean) => void
  /** Шторка (SheetClean): сначала Buy / Buy + Arm, ниже текстовый ряд Pin · Share · Receipt и «Full X-Ray» справа. */
  compact?: boolean
  onFull?: () => void
}

/** Действия (TokenCard): ряд Pin / Share card / Save receipt и Buy / Buy + Arm. Buy + Arm — только если пул поддерживает Escape Hatch. */
export function TokenActions({ mint, token, verdict, receiptUrl, armed, original, onOpenToken, onArm, onTrade, compact, onFull }: Props) {
  const [notice, setNotice] = useState<Notice | null>(null)
  const notify = (text: string, danger = false) => setNotice(text ? { text, danger } : null)
  const buy = onTrade ? (
    <View style={{ flexDirection: 'row', gap: space[2] }}>
      <View style={{ flex: 1 }}>
        <Button label={t('trade.buy')} onPress={() => onTrade(false)} testID="xray-buy" variant="secondary" />
      </View>
      {token.guardSupported ? (
        <View style={{ flex: 1 }}>
          <Button label={t('xray.action.buy_arm_short')} onPress={() => onTrade(true)} testID="xray-buy-arm" />
        </View>
      ) : null}
    </View>
  ) : null
  const noticeText = notice ? <Text tone={notice.danger ? 'danger' : 'inkMuted'} variant="bodySm">{notice.text}</Text> : null
  const originalBtn = original && onOpenToken ? <Button label={t('ticker.switch_original')} onPress={() => onOpenToken(original)} variant="secondary" /> : null
  if (compact) {
    return (
      <View style={{ gap: space[2] }}>
        {originalBtn}
        {buy}
        <View style={{ alignItems: 'center', columnGap: space[4], flexDirection: 'row', flexWrap: 'wrap' }}>
          <PinButton compact level={verdict.level} mint={mint} onNotice={notify} symbol={token.symbol} />
          <ShareCardButton compact receiptUrl={receiptUrl} symbol={token.symbol} verdict={verdict} />
          <SaveReceiptButton compact onNotice={notify} verdictId={verdict.id} />
          <View style={{ flex: 1 }} />
          {onFull ? <Button label={t('sheet.full_xray')} onPress={onFull} testID="sheet-full-xray" variant="text" /> : null}
        </View>
        {noticeText}
      </View>
    )
  }
  return (
    <View style={{ borderTopColor: color.line, borderTopWidth: 1, gap: space[2], paddingTop: space[2] }}>
      <View style={{ flexDirection: 'row' }}>
        <PinButton level={verdict.level} mint={mint} onNotice={notify} symbol={token.symbol} />
        <ShareCardButton receiptUrl={receiptUrl} symbol={token.symbol} verdict={verdict} />
        <SaveReceiptButton onNotice={notify} verdictId={verdict.id} />
      </View>
      {noticeText}
      {originalBtn}
      {onArm && token.guardSupported && !armed ? <Button label={t('guard.arm')} onPress={onArm} variant="secondary" /> : null}
      {buy}
    </View>
  )
}
