import Ionicons from '@expo/vector-icons/Ionicons'
import type { TradeQuoteResponse } from '@scry/shared'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useRef, useState } from 'react'
import { ActivityIndicator, Pressable, Switch, Text, TextInput, View } from 'react-native'

import { isWalletCanceled } from '@/features/wallet/util/is-wallet-canceled'
import { formatError } from '@/features/wallet/util/format-error'
import { CoinGeckoAttribution, ComputedBySCRY } from '@/lib/attribution'
import { formatUsd } from '@/lib/format'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { useExecuteTrade, useTradeQuote } from '../data-access/use-trade'
import { buttonMode, CHECK_VIEW, HOLD_MS, parseAmount, PRESETS } from '../util/trade'

const chip = (on: boolean) => `rounded-full px-4 py-2 ${on ? 'bg-neutral-900 dark:bg-white' : 'bg-neutral-100 dark:bg-neutral-800'}`
const chipText = (on: boolean) => `font-semibold ${on ? 'text-white dark:text-black' : 'text-foreground'}`

function Summary({ q }: { q: TradeQuoteResponse }) {
  const cv = CHECK_VIEW[q.check]
  const lv = q.verdictLevel ? LEVEL_VIEW[q.verdictLevel] : null
  return (
    <View className={`gap-2 rounded-2xl p-4 ${cv.bgClass}`}>
      <View accessibilityLabel={t(cv.labelKey)} className="flex-row items-center gap-2">
        <Ionicons color={cv.color} name={cv.icon} size={28} />
        <Text className={`text-xl font-extrabold ${cv.textClass}`}>{t(cv.labelKey)}</Text>
      </View>
      <Text className="text-foreground">{t('trade.out', { out: q.quotedOutUi })}</Text>
      <Text className="text-muted">
        {q.deviationBps === null ? t('trade.no_ref') : t('trade.deviation', { pct: (q.deviationBps / 100).toFixed(2) })}
        {' · '}{t('trade.impact', { pct: q.priceImpactPct })}
      </Text>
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

/** Кнопка: OK — тап, WARN — удержание HOLD_MS (§4.8 п.3), BLOCK — неактивна. */
function ActionButton({ mode, busy, label, onConfirm }: { mode: ReturnType<typeof buttonMode>; busy: boolean; label: string; onConfirm: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [holding, setHolding] = useState(false)
  const stop = () => { clearTimeout(timer.current); setHolding(false) }
  const off = mode === 'disabled' || busy
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: off }}
      className={`items-center rounded-2xl p-4 ${off ? 'bg-neutral-300 dark:bg-neutral-700' : mode === 'hold' ? 'bg-red-700' : 'bg-green-700'}`}
      disabled={off}
      onPress={mode === 'press' ? onConfirm : undefined}
      onPressIn={mode === 'hold' ? () => { setHolding(true); timer.current = setTimeout(() => { stop(); onConfirm() }, HOLD_MS) } : undefined}
      onPressOut={mode === 'hold' ? stop : undefined}
    >
      {busy ? <ActivityIndicator color="#fff" /> : <Text className="text-base font-bold text-white">{mode === 'hold' ? (holding ? t('trade.holding') : t('trade.hold', { label })) : label}</Text>}
    </Pressable>
  )
}

/** Кадр Trade §4.8: сумма -> котировка + проверка цены -> Buy (+ Arm одной подписью). */
export function TradeCard({ mint, guardSupported, onDone }: { mint: string; guardSupported: boolean; onDone?: () => void }) {
  const { account, connect } = useMobileWallet()
  const [unit, setUnit] = useState<'SOL' | 'USD'>('SOL')
  const [text, setText] = useState('')
  const [arm, setArm] = useState(guardSupported)
  const value = parseAmount(text)
  const quote = useTradeQuote(mint, value === null ? null : { value, unit }, arm && guardSupported)
  const exec = useExecuteTrade()
  const q = quote.data
  const failed = exec.isError && !isWalletCanceled(exec.error)
  const done = exec.data?.confirms.every((c) => c.status === 'confirmed')

  return (
    <View className="gap-4">
      <Text className="text-lg font-semibold text-foreground">{t('trade.title')}</Text>
      <View className="flex-row gap-2">
        {(['SOL', 'USD'] as const).map((u) => (
          <Pressable accessibilityRole="button" className={chip(unit === u)} key={u} onPress={() => { setUnit(u); setText('') }}>
            <Text className={chipText(unit === u)}>{u}</Text>
          </Pressable>
        ))}
      </View>
      <View className="flex-row flex-wrap gap-2">
        {PRESETS[unit].map((p) => (
          <Pressable accessibilityRole="button" className={chip(value === p)} key={p} onPress={() => setText(String(p))}>
            <Text className={chipText(value === p)}>{p}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        accessibilityLabel={t('trade.amount', { unit })}
        className="rounded-xl bg-neutral-100 p-3 text-foreground dark:bg-neutral-900"
        keyboardType="decimal-pad"
        onChangeText={setText}
        placeholder={t('trade.amount', { unit })}
        value={text}
      />
      {guardSupported ? (
        <View className="flex-row items-center justify-between">
          <Text className="flex-1 text-foreground">{t('trade.arm_now')}</Text>
          <Switch accessibilityLabel={t('trade.arm_now')} onValueChange={setArm} value={arm} />
        </View>
      ) : null}

      {!account ? (
        <Pressable accessibilityRole="button" className="items-center rounded-2xl bg-neutral-900 p-4 dark:bg-white" onPress={() => void connect().catch(() => {})}>
          <Text className="font-bold text-white dark:text-black">{t('wallet.connect')}</Text>
        </Pressable>
      ) : quote.isFetching ? <ActivityIndicator accessibilityLabel={t('trade.quoting')} />
        : quote.isError ? <Text className="text-foreground">{t('trade.quote_error')}</Text>
        : q ? <Summary q={q} /> : null}

      {account && q ? (
        <ActionButton
          busy={exec.isPending}
          label={t(arm && guardSupported ? 'xray.action.buy_arm' : 'trade.buy')}
          mode={buttonMode(q)}
          onConfirm={() => exec.mutate(q)}
        />
      ) : null}
      {exec.isPending ? <Text className="text-muted">{t('trade.signing')}</Text> : null}
      {failed ? <Text className="text-red-700 dark:text-red-400">{t('trade.failed', { msg: formatError(exec.error) })}</Text> : null}
      {exec.data ? (
        <Pressable accessibilityRole="button" onPress={onDone}>
          <Text className="text-foreground">{t(done ? 'trade.done' : 'trade.pending')}</Text>
        </Pressable>
      ) : null}
      <CoinGeckoAttribution variant="footer" />
    </View>
  )
}
