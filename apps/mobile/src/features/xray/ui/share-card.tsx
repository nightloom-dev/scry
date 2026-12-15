import type { Verdict } from '@scry/shared'
import { type ComponentRef, type Ref, useRef } from 'react'
import { Alert, PixelRatio, View } from 'react-native'
import Svg, { Line } from 'react-native-svg'
import { captureRef } from 'react-native-view-shot'

import { ScryNative } from '../../../../modules/scry-native'
import { CoinGeckoLogo } from '@/lib/attribution'
import { ellipsify } from '@/lib/format'
import { t } from '@/lib/i18n'
import { ActionTile } from '@/lib/ui/action-tile'
import { Glyph } from '@/lib/ui/badge'
import { tokenBadge, verdictBadge } from '@/lib/ui/badge-view'
import { Text, type TextProps } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'
import { topFacts } from '../util/xray-card'
import { factTone, formatCheckedAt, receiptPath } from '../util/share-card'
import { tokenTitle } from '../util/xray-views'

// 1080x1350 PNG. Style sizes in this file are PNG pixels; the card is scaled in the wrapper
// by a single factor of 1/PixelRatio: the wrapper takes exactly 1080x1350 physical px, so the capture needs no huge bitmap and no downscale.
const PX = { width: 1080, height: 1350 }
const PAD = 72
const K = 1 / PixelRatio.get()
const LABEL = { fontSize: 24, lineHeight: 32, letterSpacing: 1.92 } as const

/** Image text: system font scaling is off, otherwise the size drifts. */
const T = (p: TextProps) => <Text allowFontScaling={false} {...p} />

/** Bordered badge (token status, attribution). */
function Outline({ border, children, tone }: { border: keyof typeof color; children: string; tone: keyof typeof color }) {
  return (
    <View style={{ alignSelf: 'flex-start', borderColor: color[border], borderRadius: radius.md, borderWidth: 2, paddingHorizontal: 16, paddingVertical: 6 }}>
      <T style={LABEL} tone={tone} variant="label">{children}</T>
    </View>
  )
}

/** Dark card; attribution is the logo plus texts. */
function Card({ receiptUrl, ref, symbol, verdict }: { receiptUrl?: string; ref: Ref<ComponentRef<typeof View>>; symbol: string; verdict: Verdict }) {
  const vb = verdictBadge(verdict.level)
  const token = tokenBadge(verdict.status)
  return (
    <View collapsable={false} importantForAccessibility="no-hide-descendants" pointerEvents="none" ref={ref} style={{ position: 'absolute', left: -4000, top: 0, width: PX.width * K, height: PX.height * K, overflow: 'hidden' }}>
    <View style={{ ...PX, transform: [{ scale: K }], transformOrigin: 'top left', backgroundColor: color.bg000, padding: PAD }}>
      <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
        <T style={{ fontSize: 56, lineHeight: 56, letterSpacing: -2.24 }} variant="title">SCRY</T>
        <T style={LABEL} tone="inkMuted" variant="label">{formatCheckedAt(verdict.dataAsOf)}</T>
      </View>

      <View style={{ alignItems: 'center', flexDirection: 'row', gap: 24, marginTop: 96 }}>
        <T numberOfLines={1} style={{ fontSize: 56, lineHeight: 64, letterSpacing: -1.12, flexShrink: 1 }} variant="title">{tokenTitle({ symbol, name: '', mint: verdict.mint })}</T>
        {token ? <Outline border={token.fg === 'ink' ? 'lineStrong' : token.fg} tone={token.fg}>{t(token.labelKey)}</Outline> : null}
        <View style={{ flex: 1 }} />
        <T style={{ fontFamily: font.monoRegular, fontSize: 32, lineHeight: 40 }} tone="inkMuted" variant="data">{ellipsify(verdict.mint)}</T>
      </View>

      <View style={{ alignItems: 'flex-end', flexDirection: 'row', gap: 40, marginTop: 48 }}>
        {/* Box of 240 for a 280 line: a line-height below the font size would let Android clip the glyph. */}
        <View style={{ height: 240, justifyContent: 'center' }}>
          <T style={{ fontSize: 280, lineHeight: 280, letterSpacing: -11.2 }} variant="score">{String(verdict.score)}</T>
        </View>
        <View style={{ flex: 1, paddingBottom: 12 }}>
          <View style={{ alignItems: 'center', flexDirection: 'row' }}>
            <View style={{ alignItems: 'center', backgroundColor: color[vb.bg], borderRadius: radius.md, flexDirection: 'row', gap: 16, paddingHorizontal: 20, paddingVertical: 10 }}>
              <Glyph shape={vb.shape} size={24} tone={vb.fg} />
              <T style={LABEL} tone={vb.fg} variant="label">{t(vb.labelKey)}</T>
            </View>
            <T style={{ ...LABEL, marginLeft: 24 }} tone="inkFaint" variant="label">/ 100</T>
          </View>
          <View style={{ height: 48, marginTop: 24 }}>
            <Svg height={20} style={{ bottom: 0, position: 'absolute' }} width="100%">
              <Line stroke={color.lineStrong} strokeDasharray="2 12" strokeWidth={20} x1={0} x2="100%" y1={10} y2={10} />
            </Svg>
            <View style={{ backgroundColor: color[vb.fg], bottom: 0, left: `${verdict.score}%`, position: 'absolute', top: 0, width: 4 }} />
          </View>
        </View>
      </View>

      <T numberOfLines={2} style={{ fontSize: 64, lineHeight: 72, letterSpacing: -1.28, marginTop: 56 }} variant="title">{t(verdict.headline)}</T>

      <View style={{ borderBottomColor: color.line, borderBottomWidth: 2, marginTop: 56 }}>
        {topFacts(verdict.facts).map((f) => (
          <View key={f.rule} style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 2, flexDirection: 'row', gap: 24, height: 96, justifyContent: 'space-between' }}>
            <T numberOfLines={1} style={{ ...LABEL, flexShrink: 0, fontFamily: font.monoRegular, maxWidth: 360 }} tone="inkFaint" variant="label">{t(`xray.group.${f.group}`)}</T>
            <T adjustsFontSizeToFit minimumFontScale={0.6} numberOfLines={1} style={{ flex: 1, fontSize: 32, lineHeight: 40, textAlign: 'right' }} tone={factTone(f.severity)} variant="data">{t(f.title)}</T>
          </View>
        ))}
      </View>

      <View style={{ alignItems: 'flex-end', bottom: PAD, flexDirection: 'row', gap: 24, justifyContent: 'space-between', left: PAD, position: 'absolute', right: PAD }}>
        {receiptUrl ? (
          <View style={{ flexShrink: 1 }}>
            <T style={LABEL} tone="inkFaint" variant="label">{t('xray.share.receipt_label')}</T>
            <T ellipsizeMode="head" numberOfLines={1} style={{ fontFamily: font.monoRegular, fontSize: 32, lineHeight: 40 }} variant="data">{receiptPath(receiptUrl)}</T>
          </View>
        ) : <View />}
        <View style={{ alignItems: 'flex-end', gap: 12 }}>
          <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3] }}>
            <CoinGeckoLogo height={32} />
            <Outline border="line" tone="inkMuted">{t('attribution.coingecko')}</Outline>
          </View>
          <T style={LABEL} tone="inkFaint" variant="label">{t('xray.share.computed_by')}</T>
        </View>
      </View>
    </View>
    </View>
  )
}

/** "Share card" button: off-screen card -> PNG -> system share. receiptUrl only if the receipt is saved. */
export function ShareCardButton({ symbol, receiptUrl, verdict, compact, disabled }: { disabled?: boolean; symbol: string; receiptUrl?: string; verdict: Verdict; compact?: boolean }) {
  const ref = useRef<ComponentRef<typeof View>>(null)
  const share = async () => {
    try {
      const uri = await captureRef(ref, { ...PX, format: 'png', result: 'tmpfile' })
      // title is the chooser title (e2e looks for it); text is the receipt link, if saved (ADR-0020).
      // The PNG is not deleted: the recipient reads the URI asynchronously, and view-shot cleans its own captures.
      await ScryNative.shareImage(uri, { title: t('xray.share.button'), text: receiptUrl ? t('xray.share.receipt', { url: receiptUrl }) : undefined })
    } catch (e) {
      // In release the cause shows only in logcat (ReactNativeJS): captureRef and shareImage fail with different codes.
      console.warn(`share card failed: ${e instanceof Error ? e.message : String(e)}`)
      Alert.alert(t('xray.share.failed'))
    }
  }
  return (
    <>
      <Card receiptUrl={receiptUrl} ref={ref} symbol={symbol} verdict={verdict} />
      <ActionTile disabled={disabled} hint={disabled ? t('xray.action.hold') : undefined} shortLabel={compact ? t('xray.action.share_short') : undefined} icon="share" label={t('xray.share.button')} onPress={() => void share()} testID="xray-share-card" />
    </>
  )
}
