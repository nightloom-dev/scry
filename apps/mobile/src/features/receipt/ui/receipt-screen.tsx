import { ActivityIndicator, Linking, Share, View } from 'react-native'

import { explorerTxUrl } from '@/lib/explorer'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { ellipsify, formatUtcClock, formatUtcDate } from '@/lib/format'
import { t } from '@/lib/i18n'
import { VerdictBadge } from '@/lib/ui/badge'
import { Button } from '@/lib/ui/button'
import { FactRow } from '@/lib/ui/fact-row'
import { Screen } from '@/lib/ui/screen'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'
import { ConfirmRetry } from '@/features/wallet/ui/confirm-retry'
import { SignErrorText } from '@/features/wallet/ui/sign-error-text'
import { outcomeKey } from '@/features/wallet/util/sign-bundle'
import { useAnchorReceipt, useReceipts } from '../data-access/use-receipts'
import { WRONG_CLUSTER } from '../util/receipts'

/** Длинное значение (хэш, подпись, минт): подпись label и моноширинный перенос по символам, выделяемый для сверки. */
const Hash = ({ k, v }: { k: string; v: string }) => (
  <View style={{ borderTopColor: color.line, borderTopWidth: 1, gap: space[1], paddingVertical: space[3] }}>
    <Text tone="inkFaint" variant="label">{t(k)}</Text>
    <Text selectable style={{ fontFamily: font.monoRegular, fontSize: 12, lineHeight: 18 }} tone="inkFaint">{v}</Text>
  </View>
)

/** Квитанция §9.3 (Receipt.dc.html): карточка вердикта, подпись сервера, статус и Explorer-ссылка memo-транзакции, атрибуции. Данные — локальный список. */
export function ReceiptScreen({ hash }: { hash: string }) {
  const { data, isLoading } = useReceipts()
  const { anchor, prep, sign } = useAnchorReceipt()
  const back = t('screen.receipt.title')
  if (isLoading) return <Screen back={back} testID="receipt-screen"><ActivityIndicator color={color.ink} style={{ marginTop: space[6] }} /></Screen>
  const r = data?.find((x) => x.hash === hash)
  if (!r) return <Screen back={back} testID="receipt-screen"><Text style={{ marginTop: space[6] }} tone="inkMuted" variant="bodySm">{t('receipt.not_found')}</Text></Screen>

  const { payload: p } = r
  const err = prep.error ?? sign.error
  const outcome = sign.data ? outcomeKey(sign.data, 'receipt') : r.memoSignature ? 'receipt.done' : null
  const busy = prep.isPending || sign.isPending
  // «Отправлено, статус неизвестен»: повторная подпись спрятана до перезахода, чтобы не слать memo дважды.
  const canAnchor = !r.memoSignature && !busy && outcome !== 'receipt.pending' && outcome !== 'sign.unconfirmed' && outcome !== 'receipt.done'
  return (
    <Screen back={back} testID="receipt-screen">
      <View style={{ backgroundColor: color.bg100, borderColor: color.line, borderRadius: radius.md, borderWidth: 1, marginTop: space[3], padding: 20 }}>
        <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text tone="inkMuted" variant="label">{t('receipt.card_title')}</Text>
          <Text tone="inkFaint" variant="label">{formatUtcDate(p.issuedAt, true)}</Text>
        </View>
        <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: space[4] }}>
          <Text style={{ fontFamily: font.semibold }}>{ellipsify(p.mint, 4)}</Text>
          <View style={{ alignItems: 'flex-end', gap: space[1] }}>
            <VerdictBadge level={p.level} />
            <Text variant="data">{`${p.score} / 100`}</Text>
          </View>
        </View>
        <Text accessibilityRole="header" style={{ marginTop: space[4] }} variant="heading">{t(p.headlineKey)}</Text>
        <View style={{ marginTop: space[3] }}>
          <FactRow label={t('receipt.data_as_of')} value={`${formatUtcClock(p.dataAsOf)} UTC`} />
          <Hash k="receipt.mint" v={p.mint} />
          <Hash k="receipt.facts_digest" v={p.factsDigest} />
          <Hash k="receipt.verdict_hash" v={p.verdictHash} />
          <Hash k="receipt.signature" v={r.signature} />
          <FactRow label={t('receipt.memo_tx')} testID="receipt-memo-status" tone={outcome === 'receipt.done' ? 'clean' : 'inkMuted'} value={t(outcome ?? 'receipt.not_anchored')} />
        </View>
        {r.memoSignature ? (
          <View style={{ marginTop: space[1] }}>
            <Button label={t('incident.explorer')} onPress={() => void Linking.openURL(explorerTxUrl(r.memoSignature as string, r.memo.cluster))} testID="receipt-explorer" variant="text" />
          </View>
        ) : null}
        <View style={{ gap: space[2], marginTop: space[3] }}>
          <CoinGeckoAttribution variant="inline" />
          <ComputedBySCRY />
        </View>
      </View>

      <View style={{ gap: space[2], marginTop: 'auto', paddingTop: space[6] }}>
        {canAnchor ? (
          <View style={{ gap: space[1] }}>
            <Text tone="inkMuted" variant="bodySm">{t('guard.tx_list')}</Text>
            {r.memo.transactions.map((x, i) => <Text key={`${x.purpose}${i}`} tone="inkMuted" variant="bodySm">{`${i + 1}. ${t(x.description)}`}</Text>)}
          </View>
        ) : null}
        <ConfirmRetry prefix="receipt" sign={sign} />
        {busy ? <ActivityIndicator color={color.ink} /> : null}
        {err ? <SignErrorText error={err} failedKey="receipt.failed_msg" msg={err.message === WRONG_CLUSTER ? t(WRONG_CLUSTER) : undefined} /> : null}
        <Button label={t('receipt.share')} onPress={() => void Share.share({ message: r.url })} testID="receipt-share" />
        {canAnchor ? <Button label={t('receipt.anchor')} onPress={() => anchor(r)} testID="receipt-anchor" variant="secondary" /> : null}
      </View>
    </Screen>
  )
}
