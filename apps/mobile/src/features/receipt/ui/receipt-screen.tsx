import Ionicons from '@expo/vector-icons/Ionicons'
import { Button } from 'heroui-native/button'
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native'

import { explorerTxUrl } from '@/features/incident/util/incident'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { isSignDeclined, isWalletCanceled } from '@/features/wallet/util/wallet-error'
import { formatError } from '@/features/wallet/util/format-error'
import { outcomeKey } from '@/features/wallet/util/sign-bundle'
import { useAnchorReceipt, useReceipts } from '../data-access/use-receipts'
import { WRONG_CLUSTER } from '../util/receipts'

const Row = ({ k, v }: { k: string; v: string }) => (
  <View className="gap-0.5">
    <Text className="text-xs text-muted">{t(k)}</Text>
    <Text className="text-foreground" selectable>{v}</Text>
  </View>
)

/** Квитанция §9.3: payload, подпись сервера, статус и Explorer-ссылка memo-транзакции, атрибуции. Данные — локальный список. */
export function ReceiptScreen({ hash }: { hash: string }) {
  const { data, isLoading } = useReceipts()
  const { anchor, prep, sign } = useAnchorReceipt()
  if (isLoading) return <ActivityIndicator />
  const r = data?.find((x) => x.hash === hash)
  if (!r) return <Text className="text-foreground" testID="receipt-screen">{t('receipt.not_found')}</Text>

  const { payload: p } = r
  const lv = LEVEL_VIEW[p.level]
  const err = prep.error ?? sign.error
  const declined = !!sign.error && isSignDeclined(sign.error)
  const outcome = sign.data ? outcomeKey(sign.data, 'receipt') : r.memoSignature ? 'receipt.done' : null
  const busy = prep.isPending || sign.isPending
  // «Отправлено, статус неизвестен»: повторная подпись спрятана до перезахода, чтобы не слать memo дважды.
  const canAnchor = !r.memoSignature && !busy && outcome !== 'receipt.pending' && outcome !== 'sign.unconfirmed'
  return (
    <View className="gap-4" testID="receipt-screen">
      <View accessibilityLabel={t(lv.labelKey)} className={`flex-row items-center gap-2 rounded-2xl p-4 ${lv.bgClass}`}>
        <Ionicons color={lv.color} name={lv.icon} size={28} />
        <Text className={`text-2xl font-extrabold ${lv.textClass}`}>{t(lv.labelKey)}</Text>
      </View>
      <Text className="text-foreground">{t(p.headlineKey)}</Text>
      <Row k="receipt.mint" v={p.mint} />
      <Row k="receipt.score" v={String(p.score)} />
      <Row k="receipt.facts_digest" v={p.factsDigest} />
      <Row k="receipt.verdict_hash" v={p.verdictHash} />
      <Row k="receipt.data_as_of" v={p.dataAsOf} />
      <Row k="receipt.issued_at" v={p.issuedAt} />
      <Row k="receipt.signature" v={r.signature} />
      <Text className="font-semibold text-foreground" testID="receipt-memo-status">{t(outcome ?? 'receipt.not_anchored')}</Text>
      {r.memoSignature ? (
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(explorerTxUrl(r.memoSignature as string, r.memo.cluster))} testID="receipt-explorer">
          <Text className="text-blue-600 underline dark:text-blue-400">{t('incident.explorer')}</Text>
        </Pressable>
      ) : null}
      {canAnchor ? (
        <View className="gap-2">
          <Text className="text-muted">{t('guard.tx_list')}</Text>
          {r.memo.transactions.map((x, i) => <Text className="text-foreground" key={`${x.purpose}${i}`}>{`${i + 1}. ${t(x.description)}`}</Text>)}
          <Button onPress={() => anchor(r)} testID="receipt-anchor"><Button.Label>{t('receipt.anchor')}</Button.Label></Button>
        </View>
      ) : null}
      {busy ? <ActivityIndicator /> : null}
      {declined ? <Text className="text-muted">{t('trade.declined')}</Text> : null}
      {err && !declined && !isWalletCanceled(err) ? <Text className="text-red-700 dark:text-red-400">{t('receipt.failed_msg', { msg: err.message === WRONG_CLUSTER ? t(WRONG_CLUSTER) : formatError(err) })}</Text> : null}
      <View className="flex-row flex-wrap gap-2">
        <ComputedBySCRY />
        <CoinGeckoAttribution variant="badge" />
      </View>
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
