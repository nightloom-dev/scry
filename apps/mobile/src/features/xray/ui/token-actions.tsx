import type { Verdict, XrayTokenResponse } from '@scry/shared'
import { useState } from 'react'
import { Linking, View } from 'react-native'

import { useNet } from '@/features/cluster/data-access/use-net'
import { PinButton } from '@/features/bubble/ui/pin-button'
import { SaveReceiptButton } from '@/features/receipt/ui/save-receipt-button'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Smooth } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'
import { type BuyLayout, actionLayout } from '../util/token-actions'
import { ShareCardButton } from './share-card'

type Notice = { text: string; danger: boolean }

type Props = {
  mint: string
  token: XrayTokenResponse['token']
  verdict: Verdict
  receiptUrl?: string
  armed: boolean
  /** The deep verdict is still coming: Buy, Share and Save receipt wait, Pin stays. */
  provisional?: boolean
  /** The clone's original and the jump to it. */
  original?: string | null
  onOpenToken?: (mint: string) => void
  onArm?: () => void
  /** arm: open the trade straight with Escape Hatch (Buy + Arm). */
  onTrade?: (arm: boolean) => void
  /** Sheet (SheetClean): buttons first, chosen by verdict level (`actionLayout`: DANGER gets the original/Close, with Buy anyway as text), then a text row Pin · Share · Receipt and "Full X-Ray" on the right. */
  compact?: boolean
  onFull?: () => void
  /** Close the sheet: the primary button for DANGER without an original. */
  onClose?: () => void
}

/** Actions (TokenCard): a Pin / Share card / Save receipt row and Buy / Buy + Arm. Buy + Arm only if the pool supports Escape Hatch. */
export function TokenActions({ mint, token, verdict, receiptUrl, armed, provisional = false, original, onOpenToken, onArm, onTrade, compact, onFull, onClose }: Props) {
  const [notice, setNotice] = useState<Notice | null>(null)
  const notify = (text: string, danger = false) => setNotice(text ? { text, danger } : null)
  const net = useNet()
  const layout = actionLayout(verdict.level, { net, canTrade: !!onTrade, guardSupported: token.guardSupported, hasOriginal: !!(original && onOpenToken), provisional })
  const buyBtn = (b: BuyLayout['buy'][number]) => {
    const arm = b.kind === 'buy_arm'
    const label = b.style === 'text' ? t('xray.action.buy_anyway') : arm ? t('xray.action.buy_arm_short') : t('trade.buy')
    return (
      <View key={b.kind} style={b.style === 'text' ? undefined : { flex: 1 }}>
        <Button accessibilityHint={layout.hold ? t('xray.action.hold') : undefined} accessibilityLabel={b.style === 'text' && arm ? t('xray.action.buy_anyway_arm') : undefined} danger={b.style === 'text'} disabled={layout.hold} label={label} onPress={() => onTrade?.(arm)} testID={arm && b.style !== 'text' ? 'xray-buy-arm' : 'xray-buy'} variant={b.style} />
      </View>
    )
  }
  const solid = layout.buy.filter((b) => b.style !== 'text')
  const openDrill = () => {
    void Linking.openURL('scry://drill')
    onClose?.()
  }
  const buy = (
    <>
      {layout.devnetNote ? (
        <View style={{ gap: space[2] }}>
          <Text tone="inkMuted" variant="bodySm">{t('xray.devnet_note')}</Text>
          <Button label={t('xray.open_drill')} onPress={openDrill} testID="xray-open-drill" variant="secondary" />
        </View>
      ) : null}
      {solid.length ? <View style={{ flexDirection: 'row', gap: space[2] }}>{solid.map(buyBtn)}</View> : null}
      {layout.buy.filter((b) => b.style === 'text').map(buyBtn)}
      {net === 'mainnet' && layout.buy.length ? <Text tone="inkMuted" variant="bodySm">{t('xray.mainnet_note')}</Text> : null}
    </>
  )
  const holdText = provisional ? <Smooth fade><Text tone="inkMuted" variant="bodySm">{t('xray.action.hold')}</Text></Smooth> : null
  const noticeText = notice ? <Smooth exit fade><Text tone={notice.danger ? 'danger' : 'inkMuted'} variant="bodySm">{notice.text}</Text></Smooth> : null
  const originalBtn = layout.original && original && onOpenToken ? <Button label={t('ticker.switch_original')} onPress={() => onOpenToken(original)} variant={layout.original} /> : null
  const closeBtn = compact && layout.close && onClose ? <Button label={t('overlay.close')} onPress={onClose} testID="xray-close" /> : null
  if (compact) {
    return (
      <Smooth fade style={{ gap: space[2] }}>
        {originalBtn}
        {closeBtn}
        {buy}
        {/* The divider separates buying from the neutral tools, so "Buy anyway" does not read as Pin/Share/Receipt. */}
        <View style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, columnGap: space[4], flexDirection: 'row', flexWrap: 'wrap', marginTop: space[2] }}>
          <PinButton compact level={verdict.level} mint={mint} onNotice={notify} symbol={token.symbol} />
          <ShareCardButton compact disabled={provisional} receiptUrl={receiptUrl} symbol={token.symbol} verdict={verdict} />
          <SaveReceiptButton compact disabled={provisional} onNotice={notify} verdictId={verdict.id} />
          <View style={{ flex: 1 }} />
          {onFull ? <Button label={t('sheet.full_xray')} onPress={onFull} testID="sheet-full-xray" variant="text" /> : null}
        </View>
        {holdText}
        {noticeText}
      </Smooth>
    )
  }
  return (
    <Smooth fade style={{ borderTopColor: color.line, borderTopWidth: 1, gap: space[2], paddingTop: space[2] }}>
      <View style={{ flexDirection: 'row' }}>
        <PinButton level={verdict.level} mint={mint} onNotice={notify} symbol={token.symbol} />
        <ShareCardButton disabled={provisional} receiptUrl={receiptUrl} symbol={token.symbol} verdict={verdict} />
        <SaveReceiptButton disabled={provisional} onNotice={notify} verdictId={verdict.id} />
      </View>
      {holdText}
      {noticeText}
      {originalBtn}
      {onArm && token.guardSupported && net === 'devnet' && !armed ? <Button label={t('guard.arm')} onPress={onArm} variant="secondary" /> : null}
      {buy}
    </Smooth>
  )
}
