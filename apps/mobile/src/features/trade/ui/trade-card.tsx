import Ionicons from '@expo/vector-icons/Ionicons'
import type { TradeQuoteResponse } from '@scry/shared'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ActivityIndicator, Pressable, Switch, Text, TextInput, View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { ConfirmRetry } from '@/features/wallet/ui/confirm-retry'
import { SignErrorText } from '@/features/wallet/ui/sign-error-text'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { formatNum, formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { refreshGuards } from '@/lib/refresh-guards'
import { LEVEL_VIEW } from '@/lib/level-view'
import { chip, chipText } from '@/lib/ui/chip'
import { useSignBundle } from '@/features/wallet/data-access/use-sign-bundle'
import { useSignLock } from '@/features/wallet/data-access/use-sign-lock'
import { PendingExplorerLink } from '@/features/wallet/ui/pending-explorer-link'
import { canResetOutcome, outcomeKey } from '@/features/wallet/util/sign-bundle'
import { useTradeQuote } from '../data-access/use-trade'
import { buttonMode, CHECK_VIEW, HOLD_MS, isAmbiguousAmount, parseAmount, PRESETS } from '../util/trade'


function Summary({ q }: { q: TradeQuoteResponse }) {
  const cv = CHECK_VIEW[q.check]
  const lv = q.verdictLevel ? LEVEL_VIEW[q.verdictLevel] : null
  return (
    <View className={`gap-2 rounded-2xl p-4 ${cv.bgClass}`}>
      <View accessibilityLabel={t(cv.labelKey)} className="flex-row items-center gap-2">
        <Ionicons color={cv.color} name={cv.icon} size={28} />
        <Text className={`text-xl font-extrabold ${cv.textClass}`}>{t(cv.labelKey)}</Text>
      </View>
      <Text className="text-foreground">{t('trade.out', { out: formatNum(q.quotedOutUi) })}</Text>
      <Text className="text-muted">
        {q.deviationBps === null ? t('trade.no_ref') : t(q.lossUsd === null ? 'trade.deviation_pct' : 'trade.deviation', { pct: (q.deviationBps / 100).toFixed(2), usd: formatUsd(q.lossUsd) })}
        {' · '}{t('trade.impact', { pct: formatNum(q.priceImpactPct) })}
      </Text>
      {q.floorPct !== null ? <Text className="text-foreground">{t('trade.floor_auto', { pct: q.floorPct })}</Text> : null}
      {q.checkReasons.map((r) => <Text className={cv.textClass} key={r.key}>{t(r)}</Text>)}
      {q.check === 'BLOCK' && q.lossUsd !== null ? <Text className="font-semibold text-red-700 dark:text-red-400">{t('trade.loss', { usd: formatUsd(q.lossUsd) })}</Text> : null}
      {q.check === 'WARN' && lv ? <Text className="text-muted">{t('trade.verdict', { level: t(lv.labelKey) })}</Text> : null}
      <View className="flex-row flex-wrap gap-2">
        <ComputedBySCRY />
        <CoinGeckoAttribution variant="badge" />
      </View>
    </View>
  )
}

/** Кнопка: OK — тап, WARN — нативное удержание HOLD_MS (§4.8 п.3; onLongPress отменяется и доступен в TalkBack), BLOCK — неактивна. */
function ActionButton({ mode, off, label, busy, onConfirm }: { mode: ReturnType<typeof buttonMode>; off: boolean; label: string; busy: boolean; onConfirm: () => void }) {
  const [holding, setHolding] = useState(false)
  const dead = mode === 'disabled' || off
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: dead }}
      className={`items-center rounded-2xl p-4 ${dead ? 'bg-neutral-300 dark:bg-neutral-700' : mode === 'hold' ? 'bg-red-700' : 'bg-green-700'}`}
      delayLongPress={HOLD_MS}
      disabled={dead}
      onLongPress={mode === 'hold' ? onConfirm : undefined}
      onPress={mode === 'press' ? onConfirm : undefined}
      onPressIn={() => setHolding(true)}
      onPressOut={() => setHolding(false)}
    >
      {busy ? <ActivityIndicator color="#fff" /> : <Text className="text-base font-bold text-white">{mode === 'hold' ? (holding ? t('trade.holding') : t('trade.hold', { label })) : label}</Text>}
    </Pressable>
  )
}

/** Кадр Trade §4.8: сумма -> котировка + проверка цены -> Buy (+ Arm одной подписью). */
export function TradeCard({ mint, guardSupported, onArm, onDone }: { mint: string; guardSupported: boolean; onArm?: () => void; onDone?: () => void }) {
  const { account, busy: connecting, connect } = useWalletSession()
  const [unit, setUnit] = useState<'SOL' | 'USD'>('SOL')
  const [text, setText] = useState('')
  const [arm, setArm] = useState(guardSupported)
  const value = parseAmount(text)
  const { quote, settled } = useTradeQuote(mint, value === null ? null : { value, unit }, arm && guardSupported)
  const exec = useSignBundle()
  const qc = useQueryClient()
  const refresh = () => refreshGuards(qc) // Buy(+Arm) меняет позиции и список Guard; зовётся из mutationFn — переживает закрытие шторки
  const { lock, begin } = useSignLock(mint, exec) // после «закрыть → открыть» итога нет, а подпись той же покупки ещё может пройти (A-60)
  const held = lock && !exec.isPending && !exec.data
  const q = quote.data
  // Котировка годна только свежая, по текущей сумме и после завершённого запроса (§4.8: цена подписи = цена проверки).
  const fresh = quote.isSuccess && !quote.isFetching && settled
  const input = (f: () => void) => () => { f(); if (!exec.isPending && canResetOutcome(exec.data)) exec.reset() }
  const confirm = () => {
    if (q?.bundle && !lock) { begin(); exec.mutate(q.bundle, { onSigned: refresh, onRetried: refresh }) }
  }
  const txs = q?.bundle?.transactions ?? []

  return (
    <View className="gap-4">
      <Text className="text-lg font-semibold text-foreground">{t('trade.title')}</Text>
      <View className="flex-row gap-2">
        {(['SOL', 'USD'] as const).map((u) => (
          <Pressable accessibilityRole="button" className={chip(unit === u)} key={u} onPress={input(() => { setUnit(u); setText('') })}>
            <Text className={chipText(unit === u)}>{u}</Text>
          </Pressable>
        ))}
      </View>
      <View className="flex-row flex-wrap gap-2">
        {PRESETS[unit].map((p) => (
          <Pressable accessibilityRole="button" className={chip(value === p)} key={p} onPress={input(() => setText(String(p)))}>
            <Text className={chipText(value === p)}>{p}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        accessibilityLabel={t('trade.amount', { unit })}
        className="rounded-xl bg-neutral-100 p-3 text-foreground dark:bg-neutral-900"
        keyboardType="decimal-pad"
        onChangeText={(v) => input(() => setText(v))()}
        placeholder={t('trade.amount', { unit })}
        value={text}
      />
      {guardSupported ? (
        <View className="flex-row items-center justify-between">
          <Text className="flex-1 text-foreground">{t('trade.arm_now')}</Text>
          <Switch accessibilityLabel={t('trade.arm_now')} onValueChange={(v) => input(() => setArm(v))()} value={arm} />
        </View>
      ) : null}

      {!account ? (
        <WalletConnectButton
          button={
            <Pressable accessibilityRole="button" className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" disabled={connecting} onPress={() => void connect()}>
              <Text className="font-bold text-white dark:text-black">{t('wallet.connect')}</Text>
            </Pressable>
          }
        />
      ) : quote.isError ? <Text className="text-foreground">{t('trade.quote_error')}</Text>
        : q && settled ? <Summary q={q} />
        : quote.isFetching || !settled ? <ActivityIndicator accessibilityLabel={t('trade.quoting')} /> : null}

      {account && q && fresh && txs.length ? (
        <View className="gap-1">
          <Text className="text-muted">{t('trade.tx_list')}</Text>
          {txs.map((x, i) => <Text className="text-foreground" key={`${x.purpose}${i}`}>{`${i + 1}. ${t(x.description)}`}</Text>)}
        </View>
      ) : null}
      {account && q ? (
        <ActionButton
          busy={exec.isPending}
          label={t(txs.some((x) => x.purpose === 'arm') ? 'xray.action.buy_arm' : 'trade.buy')}
          mode={buttonMode(fresh ? q : undefined, Date.now())}
          off={exec.isPending || !!exec.data || !!lock}
          onConfirm={confirm}
        />
      ) : null}
      {held ? (
        <View className="gap-2">
          <Pressable accessibilityRole="button" onPress={onDone}>
            <Text className="text-foreground">{t('trade.pending')}</Text>
          </Pressable>
          <PendingExplorerLink address={account?.address} lock={lock} />
        </View>
      ) : null}
      {exec.isPending ? <Text className="text-muted">{t('trade.signing')}</Text> : null}
      {exec.isError ? <SignErrorText error={exec.error} /> : null}
      {value === null && text !== '' ? <Text className="text-muted">{t(isAmbiguousAmount(text) ? 'trade.amount_ambiguous' : 'trade.amount_invalid')}</Text> : null}
      {exec.data ? (
        <View className="gap-2">
          <Pressable accessibilityRole="button" onPress={onDone}>
            <Text className="text-foreground">{t(outcomeKey(exec.data, 'trade'))}</Text>
          </Pressable>
          <ConfirmRetry prefix="trade" sign={exec} />
          <PendingExplorerLink address={account?.address} sign={exec} />
          {exec.data.partial && !exec.data.confirms.includes('failed') && onArm && !lock ? (
            <Pressable accessibilityRole="button" className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" onPress={onArm}>
              <Text className="font-bold text-white dark:text-black">{t('trade.arm_now_btn')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
