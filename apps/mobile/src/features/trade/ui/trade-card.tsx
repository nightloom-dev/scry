import type { TradeQuoteResponse } from '@scry/shared'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type ComponentRef, type ReactNode, useEffect, useReducer, useRef, useState } from 'react'
import { useRedPhoneGate } from '@/features/onboarding/data-access/use-red-phone-gate'
import { RedPhoneSheet } from '@/features/onboarding/ui/red-phone-sheet'
import { Linking, Pressable, TextInput, View } from 'react-native'

import { useNet } from '@/features/cluster/data-access/use-net'
import { xrayTokenQuery } from '@/features/xray/data-access/use-xray-token'
import { useSignBundle } from '@/features/wallet/data-access/use-sign-bundle'
import { useSignLock } from '@/features/wallet/data-access/use-sign-lock'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { ConfirmRetry } from '@/features/wallet/ui/confirm-retry'
import { PendingExplorerLink } from '@/features/wallet/ui/pending-explorer-link'
import { SignErrorText } from '@/features/wallet/ui/sign-error-text'
import { SignStatus } from '@/features/wallet/ui/sign-status'
import { WalletConnectButton } from '@/features/wallet/ui/wallet-connect-button'
import { canResetOutcome, isPendingOutcome, needsRetry, outcomeKey } from '@/features/wallet/util/sign-bundle'
import { CoinGeckoAttribution } from '@/lib/attribution'
import { explorerTxUrl } from '@/lib/explorer'
import { ellipsify, formatNum, formatPrice, formatUsd, retryInText } from '@/lib/format'
import { t } from '@/lib/i18n'
import { refreshGuards } from '@/lib/refresh-guards'
import { appStorage } from '@/lib/storage'
import { GuardBadge, PriceCheckBadge } from '@/lib/ui/badge'
import { Button, HoldButton } from '@/lib/ui/button'
import { Segmented, Switch } from '@/lib/ui/controls'
import { FactList, FactRow, LabelRow } from '@/lib/ui/fact-row'
import { BlinkDot } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { Bone } from '@/lib/ui/skeleton'
import { color, font, radius, space, typography } from '@/lib/ui/tokens'
import { useTradeQuote } from '../data-access/use-trade'
import { buttonMode, CHECK_TONE, deviationText, doneView, initialAmount, lastUsdKey, isAmbiguousAmount, isTrainingBuy, paidPriceUsd, parseAmount, priceNote, PRESETS, QUOTE_HOLD_REFRESH_MS, quoteErrorText, quoteSignable, rateLimitText, retryWaitSec, staleQuote } from '../util/trade'

type Unit = 'SOL' | 'USD'
type Sign = ReturnType<typeof useSignBundle>
/** Quote snapshot at confirmation time: the result is shown from it, not from the quote that keeps refreshing. */
type Filled = { q: TradeQuoteResponse; unit: Unit; value: number }

/** Amount unit switch (USD/SOL). */
function UnitToggle({ unit, onChange }: { unit: Unit; onChange: (u: Unit) => void }) {
  return (
    <View accessibilityLabel={t('trade.unit_label')} accessibilityRole="radiogroup" style={{ borderColor: color.line, borderRadius: radius.sm, borderWidth: 1, flexDirection: 'row', padding: 1 }}>
      {(['USD', 'SOL'] as const).map((u) => (
        <Pressable accessibilityRole="radio" accessibilityState={{ checked: unit === u }} hitSlop={{ bottom: 8, top: 8 }} key={u} onPress={() => onChange(u)} style={{ backgroundColor: unit === u ? color.bg200 : 'transparent', borderRadius: radius.sm, height: 28, justifyContent: 'center', paddingHorizontal: 10 }}>
          <Text tone={unit === u ? 'ink' : 'inkFaint'} variant="label">{u}</Text>
        </Pressable>
      ))}
    </View>
  )
}

/** Transaction preview: exactly this list gets signed. */
function TxPreview({ txs, feeUsd }: { txs: NonNullable<TradeQuoteResponse['bundle']>['transactions']; feeUsd?: number | null }) {
  const line = { ...typography.data, fontFamily: font.monoRegular, fontSize: 12, lineHeight: 18 }
  return (
    <View style={{ backgroundColor: color.bg000, borderColor: color.line, borderRadius: radius.sm, borderWidth: 1, paddingHorizontal: space[3], paddingVertical: 10 }}>
      <View style={{ columnGap: space[2], flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <Text tone="inkFaint" variant="label">{t('trade.preview')}</Text>
        {feeUsd != null ? <Text tone="inkFaint" variant="label">{`${t('trade.fee')} ≈ ${formatPrice(feeUsd)}`}</Text> : null}
      </View>
      <View style={{ marginTop: 6 }}>
        {txs.map((x, i) => (
          <View key={`${x.purpose}${i}`} style={{ flexDirection: 'row', gap: space[3] }}>
            <Text style={[line, { color: color.inkFaint }]}>{i + 1}</Text>
            <Text style={[line, { color: color.inkMuted, flex: 1 }]}>{t(x.description)}</Text>
          </View>
        ))}
      </View>
    </View>
  )
}

/** Signing result (done and signing states): the quote snapshot, the signature from the result, SignStatus for "status unknown". */
function TradeResult({ exec, filled, symbol, address, onArm, onDone, locked, guardSupported }: { exec: Sign; filled: Filled | null; symbol?: string; address?: string; onArm?: () => void; onDone?: () => void; locked: boolean; guardSupported: boolean }) {
  const r = exec.data!
  const rp = useRedPhoneGate()
  const key = outcomeKey(r, 'trade')
  const done = key === 'trade.done' && !!filled
  const q = filled?.q
  const arm = !!q?.bundle?.transactions.some((x) => x.purpose === 'arm')
  const armed = done && arm
  // The first arm is signed together with the buy (Buy + Arm): ask for Red Phone setup after success so the quote does not expire.
  const { gate } = rp
  useEffect(() => {
    if (armed) gate(() => {}, true)
  }, [armed, gate])
  const sym = symbol ? `$${symbol}` : t('trade.token_fallback')
  const sig = r.signatures[0]
  const cluster = exec.variables?.cluster
  const view = q && filled ? doneView(q.quotedOutUi, paidPriceUsd(filled.unit, filled.value, q.quotedOutUi), r.fill) : null
  const canArm = r.partial && !r.confirms.includes('failed') && !!onArm && !locked
  // After a buy with no protection on a token that supports Escape Hatch, offer to enable it with a secondary button under "Done".
  const offerHatch = done && !arm && guardSupported && !!onArm && !locked && !r.partial
  // "Done" is primary when it is the only action; next to "Arm now" and "Check again" it is secondary (a money screen has one primary action).
  const closeBtn = onDone ? <Button label={t(key === 'trade.failed' || isPendingOutcome(r) ? 'trade.back' : 'trade.close')} onPress={onDone} variant={canArm || needsRetry(r) ? 'secondary' : 'primary'} /> : null
  if (isPendingOutcome(r) && !r.confirms.includes('failed')) {
    return (
      <SignStatus body={t(key)} kind="unknown" title={t('sign.unknown_title')}>
        <ConfirmRetry prefix="trade" sign={exec} />
        <PendingExplorerLink address={address} sign={exec} />
        {closeBtn}
      </SignStatus>
    )
  }
  return (
    <View style={{ gap: space[4] }}>
      {!r.confirms.includes('failed') ? <Text tone="inkFaint" variant="label">{t('trade.confirmed')}</Text> : null}
      <Text accessibilityRole="header" variant="heading">
        {done && q && filled ? t(r.fill ? 'trade.bought_fill' : 'trade.bought', { out: `${formatNum(view?.out ?? q.quotedOutUi)}${symbol ? ` ${symbol}` : ''}`, paid: filled.unit === 'USD' ? formatUsd(filled.value) : `${filled.value} SOL` }) : t(key)}
      </Text>
      {done && q ? (
        <FactList>
          {view?.price != null ? <FactRow label={t(view.executed ? 'trade.paid_fill' : 'trade.paid')} value={formatPrice(view.price)} /> : null}
          {q.refPriceUsd !== null ? <FactRow label={t('trade.cg_quote')} value={formatPrice(q.refPriceUsd)} /> : null}
          {sig && cluster ? <FactRow label={t('trade.tx')} onPressValue={() => void Linking.openURL(explorerTxUrl(sig, cluster))} value={ellipsify(sig)} /> : null}
          {armed ? <LabelRow label={t('trade.hatch')}><GuardBadge status="ARMED" /></LabelRow> : null}
        </FactList>
      ) : null}
      {armed ? <Text tone="inkMuted" variant="bodySm">{t('trade.armed_note', { sym })}</Text> : null}
      {rp.open ? <RedPhoneSheet after onClose={rp.close} onProceed={rp.proceed} request={rp.request} status={rp.status} /> : null}
      <SignErrorText error={exec.error} />
      <ConfirmRetry prefix="trade" sign={exec} />
      {!done ? <PendingExplorerLink address={address} sign={exec} /> : null}
      <View style={{ gap: space[2] }}>
        {canArm ? <Button label={t('trade.arm_now_btn')} onPress={() => onArm?.()} /> : null}
        {closeBtn}
        {offerHatch ? <Button label={t('guard.arm')} onPress={() => onArm?.()} variant="secondary" /> : null}
      </View>
      <CoinGeckoAttribution variant="inline" />
    </View>
  )
}

/** `fixed`: the caller sets the unit and presets (Drill: the 0.05 SOL drip); there is no unit switch, and Arm is on and cannot be turned off. */
type FixedAmount = { unit: Unit; presets: readonly number[]; value: number }

/** Trade card: amount -> quote + price check (OK/WARN/BLOCK) -> Buy (+ Arm with one signature). */
export function TradeCard({ mint, guardSupported, onArm, onDone, onQuote, fixed }: { onQuote?: () => void; mint: string; guardSupported: boolean; onArm?: () => void; onDone?: () => void; fixed?: FixedAmount }) {
  const { account, busy: connecting, connect } = useWalletSession()
  const net = useNet()
  const [unit, setUnit] = useState<Unit>(fixed?.unit ?? 'USD')
  const [text, setText] = useState(() => (fixed ? String(fixed.value) : initialAmount(appStorage.getString(lastUsdKey(net)))))
  const [arm, setArm] = useState(guardSupported)
  const [filled, setFilled] = useState<Filled | null>(null)
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const value = parseAmount(text)
  const { quote, settled } = useTradeQuote(mint, value === null ? null : { value, unit }, arm && guardSupported)
  const symbol = useQuery({ ...xrayTokenQuery(mint, account?.address), retry: false, staleTime: 5 * 60_000 }).data?.token.symbol
  const exec = useSignBundle()
  const qc = useQueryClient()
  const refresh = () => refreshGuards(qc) // Buy(+Arm) changes positions and the Guard list; called from mutationFn, so it survives the sheet closing
  const { lock, begin } = useSignLock(mint, exec) // after close and reopen there is no outcome, but the signature of the same buy may still go through
  const held = lock && !exec.isPending && !exec.data
  const q = quote.data
  // A quote is usable for the current amount, after a successful request and while young enough to sign: the signed price is the checked price.
  // Its periodic refresh being in flight does not block it, so the button does not blink on every refresh.
  const fresh = quote.isSuccess && settled && quoteSignable(quote.dataUpdatedAt, Date.now())
  const reset = () => { if (!exec.isPending && canResetOutcome(exec.data)) exec.reset() }
  const edit = (f: () => void) => () => { f(); reset() }
  const confirm = async () => {
    // A refresh started by the hold may still be in flight: sign its quote, so the wallet gets the youngest transactions.
    const r = quote.isFetching ? await quote.refetch({ cancelRefetch: false }) : quote
    if (r.isError) return // the card shows the failed refresh
    if (!quoteSignable(r.dataUpdatedAt, Date.now())) return void quote.refetch() // grew old with no render in between: the button turns off until the new quote lands
    const q = r.data
    if (q?.bundle && buttonMode(q, Date.now()) !== 'disabled' && !lock && value !== null) { setFilled({ q, unit, value }); begin(); exec.mutate(q.bundle, { onSigned: (res) => { refresh(); if (unit === 'USD' && res.signatures.length) appStorage.set(lastUsdKey(net), String(value)) }, onRetried: refresh }) }
  }
  const txs = q?.bundle?.transactions ?? []
  const shown = q && settled ? q : undefined
  // A refresh failure while a quote is shown: it is stale, so dim it, mark its age and block signing from it (fresh=false).
  const [, tick] = useReducer((n: number) => n + 1, 0) // re-render only: time is read during render, as in buttonMode
  const stale = shown ? staleQuote({ isError: quote.isError, dataUpdatedAt: quote.dataUpdatedAt }, Date.now()) : null
  const waitSec = quote.isError ? retryWaitSec(quote.error, quote.errorUpdatedAt, Date.now()) : 0
  useEffect(() => {
    if (!quote.isError) return
    const id = setInterval(tick, 5000)
    return () => clearInterval(id)
  }, [quote.isError])
  const training = !!shown && isTrainingBuy(shown, !!fixed, net)
  const mode = buttonMode(fresh ? q : undefined, Date.now())
  const off = exec.isPending || !!exec.data || !!lock
  // While the first quote is on its way: placeholders at the loaded sizes, so the card does not grow when it lands.
  const quoting = !!account && value !== null && !quote.isError && !shown && (quote.isFetching || !settled)
  const armed = arm && guardSupported
  const buyLabel = t(txs.some((x) => x.purpose === 'arm') ? 'trade.buy_arm_sign' : 'trade.buy_sign')
  const presets = fixed?.presets ?? PRESETS[unit]
  const preset: number | 'other' = presets.some((p) => p === value) ? (value as number) : text !== '' ? 'other' : -1
  const note = shown ? priceNote(shown) : null
  const hasQuote = !!shown
  useEffect(() => { if (hasQuote) onQuote?.() }, [hasQuote])
  const tone = shown && !training ? CHECK_TONE[shown.check] : 'ink'
  const solIn = shown && unit === 'USD' ? Number(shown.inLamports) / 1e9 : null

  if (exec.data) return <TradeResult address={account?.address} exec={exec} filled={filled} guardSupported={guardSupported} locked={!!lock} onArm={onArm} onDone={onDone} symbol={symbol} />

  return (
    <View>
      <View style={{ alignItems: 'center', flexDirection: 'row', height: 28, justifyContent: 'space-between' }}>
        <Text tone="inkFaint" variant="label">{t('trade.you_pay')}</Text>
        {fixed ? null : <UnitToggle onChange={(u) => edit(() => { setUnit(u); setText('') })()} unit={unit} />}
      </View>
      <View style={{ alignItems: 'baseline', flexDirection: 'row', gap: space[3], height: 56, marginTop: space[1] }}>
        <View style={{ alignItems: 'baseline', flexDirection: 'row', flexShrink: 1 }}>
          {unit === 'USD' ? <Text variant="score">$</Text> : null}
          <TextInput
            accessibilityLabel={t('trade.amount', { unit })}
            keyboardType="decimal-pad"
            onChangeText={(v) => edit(() => setText(v))()}
            placeholder="0"
            placeholderTextColor={color.inkFaint}
            ref={input}
            // Limitation: width follows the character count (monospace 56 dp is about 0.6 em); TextInput has no auto width.
            style={[typography.score, { color: color.ink, minWidth: 34, padding: 0, width: Math.max(text.length, 1) * 34 }]}
            value={text}
          />
        </View>
        {solIn !== null ? <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: font.monoMedium, fontSize: 20, lineHeight: 26 }} tone="inkMuted">{`≈ ${formatNum(solIn)} SOL`}</Text> : null}
      </View>
      <View style={{ marginTop: space[3] }}>
        <Segmented
          label={t('trade.you_pay')}
          onChange={(v) => edit(() => (v === 'other' ? (setText(''), input.current?.focus()) : setText(String(v))))()}
          options={[...presets.map((p) => ({ value: p as number | 'other', label: unit === 'USD' ? `$${p}` : String(p) })), { value: 'other' as const, label: t('trade.other') }]}
          value={preset}
        />
      </View>
      {value === null && text !== '' ? <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t(isAmbiguousAmount(text) ? 'trade.amount_ambiguous' : 'trade.amount_invalid')}</Text> : null}

      {guardSupported && !fixed ? (
        <View style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[4], marginTop: space[2], minHeight: 60, paddingVertical: space[2] }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: font.semibold }}>{t('trade.arm_now')}</Text>
            <Text tone="inkMuted" variant="bodySm">{t('trade.arm_sub')}</Text>
          </View>
          <Switch label={t('trade.arm_now')} onChange={(v) => edit(() => setArm(v))()} value={arm} />
        </View>
      ) : null}

      {!account ? (
        <View style={{ marginTop: space[4] }}>
          <WalletConnectButton button={<Button disabled={connecting} label={t('wallet.connect')} onPress={() => void connect()} />} />
        </View>
      ) : null}

      {account && quote.isError && !stale ? <Text accessibilityLiveRegion="polite" style={{ marginTop: space[4] }} variant="bodySm">{quoteErrorText(quote.error)}</Text> : null}
      {quoting ? (
        <>
          <View accessibilityLabel={t('trade.quoting')} accessibilityLiveRegion="polite" style={{ alignItems: 'center', flexDirection: 'row', gap: space[2], height: 24, marginTop: space[2] }}>
            <BlinkDot />
            <Text tone="inkFaint" variant="label">{t('trade.quoting')}</Text>
          </View>
          <View importantForAccessibility="no-hide-descendants" style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[1] }}>
            {Array.from({ length: armed ? 4 : 3 }, (_, i) => (
              <View key={i} style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', justifyContent: 'space-between', minHeight: i === 0 ? 44 : 48 }}>
                <Bone h={14} w="40%" />
                <Bone h={14} w={72} />
              </View>
            ))}
          </View>
          <View importantForAccessibility="no-hide-descendants" style={{ backgroundColor: color.bg000, borderColor: color.line, borderRadius: radius.sm, borderWidth: 1, marginTop: space[3], paddingHorizontal: space[3], paddingVertical: 10 }}>
            <Bone h={16} w="30%" />
            <View style={{ marginTop: 6 }}>
              {Array.from({ length: armed ? 2 : 1 }, (_, i) => <View key={i} style={{ height: 18, justifyContent: 'center' }}><Bone h={12} w="80%" /></View>)}
            </View>
          </View>
        </>
      ) : null}

      {account && shown && stale ? (
        <View style={{ gap: space[1], marginTop: space[2] }}>
          <View accessibilityLiveRegion="polite">
            <Text tone="caution" variant="bodySm">{t('trade.refresh_failed')}</Text>
            {rateLimitText(quote.error) ? <Text tone="inkMuted" variant="bodySm">{rateLimitText(quote.error)}</Text> : null}
          </View>
          <Text tone="inkMuted" variant="bodySm">{t('trade.quote_stale', { ago: stale.ageSec })}</Text>
        </View>
      ) : null}

      {account && shown ? (
        <View importantForAccessibility={stale ? 'no-hide-descendants' : 'auto'} style={stale ? { opacity: 0.45 } : undefined}>
          {training ? null : (
            <View style={{ alignItems: 'center', flexDirection: 'row', height: 24, justifyContent: 'space-between', marginTop: space[2] }}>
              <Text tone="inkFaint" variant="label">{t('trade.price_check')}</Text>
              <PriceCheckBadge check={shown.check} />
            </View>
          )}
          <View style={{ marginTop: space[1] }}>
            <FactList>
              <LabelRow label={t('trade.you_receive')}><Text variant="data">{`≈ ${formatNum(shown.quotedOutUi)}${symbol ? ` ${symbol}` : ''}`}</Text></LabelRow>
              <FactRow label={t('trade.vs_coingecko')} tone={tone} value={`${deviationText(shown.deviationBps) ?? '—'}${shown.lossUsd !== null ? ` · ${formatUsd(shown.lossUsd)}` : ''}`} />
              <FactRow label={t('trade.impact_label')} tone={tone} value={`${formatNum(shown.priceImpactPct)}%`} />
              {shown.floorPct !== null ? <FactRow label={t('guard.floor_title')} value={t('guard.floor_value_auto', { pct: shown.floorPct })} /> : null}
            </FactList>
          </View>
          {note ? <Text style={{ marginTop: space[3] }}>{t(note.key, note.params)}</Text> : null}
          {training ? <Text style={{ marginTop: space[1] }} tone="inkMuted" variant="bodySm">{t('trade.training_no_reference')}</Text> : shown.checkReasons.filter((r) => !(note && r.key === 'check.deviation')).map((r) => <Text key={r.key} style={{ marginTop: space[1] }} tone="inkMuted" variant="bodySm">{t(r)}</Text>)}
          {txs.length ? <View style={{ marginTop: space[3], opacity: fresh || stale ? 1 : 0.5 }}><TxPreview feeUsd={shown.feeUsd} txs={txs} /></View> : null}
        </View>
      ) : null}

      <ActionArea training={training} blocked={shown?.check === 'BLOCK'} buyLabel={buyLabel} hasQuote={!!account && !!shown} mode={mode} off={off} onConfirm={confirm} onHoldStart={() => { if (Date.now() - quote.dataUpdatedAt > QUOTE_HOLD_REFRESH_MS && !quote.isFetching) void quote.refetch() }} onRefresh={() => void quote.refetch()} refreshOnly={!!account && quote.isError && (!shown || !!stale)} refreshLabel={waitSec > 0 ? retryInText(waitSec) : t('trade.refresh')} quoting={quoting && !off} quotingLabel={t(armed ? 'trade.buy_arm_sign' : 'trade.buy_sign')} refreshOff={quote.isFetching || waitSec > 0}>
        {exec.isPending ? <SignStatus body={t('sign.waiting_body')} kind="waiting" title={t('sign.waiting_title')} /> : null}
        {held ? (
          <SignStatus body={t('sign.sent_body')} kind="sent" title={t('sign.sent_title')}>
            <PendingExplorerLink address={account?.address} lock={lock} />
            {onDone ? <Button label={t('trade.close')} onPress={onDone} variant="secondary" /> : null}
          </SignStatus>
        ) : null}
        {exec.isError ? <SignErrorText error={exec.error} /> : null}
      </ActionArea>
      <View style={{ marginTop: space[4] }}>
        <CoinGeckoAttribution variant="footer" />
      </View>
    </View>
  )
}

/** Buttons: on a quote failure, "Refresh price" with a disabled Buy under it; OK: Buy; WARN: hold for 1.5 s; BLOCK: "Refresh price" plus a disabled "Buy blocked"; signing states below. */
function ActionArea({ quoting, quotingLabel, training, blocked, buyLabel, hasQuote, mode, off, onConfirm, onHoldStart, onRefresh, refreshOnly, refreshLabel, refreshOff, children }: { training: boolean; refreshOnly: boolean; refreshLabel: string; refreshOff: boolean; quoting: boolean; quotingLabel: string; blocked: boolean; buyLabel: string; hasQuote: boolean; mode: ReturnType<typeof buttonMode>; off: boolean; onConfirm: () => void; onHoldStart: () => void; onRefresh: () => void; children: ReactNode }) {
  return (
    <View style={{ gap: space[3], marginTop: space[4] }}>
      {refreshOnly && !off ? (
        // Refresh on top, the disabled Buy below, in its old place: after a success the thumb that pressed Refresh does not land on an active Buy (the sheet is pinned to the bottom).
        <View style={{ gap: space[2] }}>
          <Button disabled={refreshOff} label={refreshLabel} onPress={onRefresh} />
          <Button disabled label={t(blocked ? 'trade.blocked' : 'trade.refresh_to_buy')} />
        </View>
      ) : hasQuote && blocked ? (
        <View style={{ flexDirection: 'row', gap: space[2] }}>
          <View style={{ flex: 1 }}><Button fill label={t('trade.refresh')} onPress={onRefresh} variant="secondary" /></View>
          <View style={{ flex: 1 }}><Button disabled fill label={t('trade.blocked')} /></View>
        </View>
      ) : hasQuote && !off ? (
        mode === 'hold' ? <HoldButton label={t(training ? 'trade.hold_buy' : 'trade.hold_anyway')} neutral={training} onConfirm={onConfirm} onHoldStart={onHoldStart} /> : <Button disabled={mode === 'disabled'} label={buyLabel} onPress={onConfirm} />
      ) : quoting ? <Button disabled label={quotingLabel} /> : null}
      {children}
    </View>
  )
}
