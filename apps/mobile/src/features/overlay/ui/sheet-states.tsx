import { type ReactNode, useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'

import { CoinGeckoAttribution } from '@/lib/attribution'
import { ellipsify } from '@/lib/format'
import { t } from '@/lib/i18n'
import { OutlineBadge } from '@/lib/ui/badge'
import { Button } from '@/lib/ui/button'
import { Icon } from '@/lib/ui/icons'
import { ScanLine } from '@/lib/ui/motion'
import { Text } from '@/lib/ui/text'
import { color, font, radius, space } from '@/lib/ui/tokens'
import { tokenTitle } from '@/features/xray/util/xray-views'
import { targetKey, type Target } from '../util/overlay-flow'

/** Body of a state without a result. */
export const Body = ({ children }: { children: ReactNode }) => <View style={{ paddingBottom: space[6], paddingHorizontal: space[6], paddingTop: 20 }}>{children}</View>

const Bar = ({ w }: { w: number }) => <View style={{ backgroundColor: color.bg200, borderRadius: radius.sm, height: 16, width: w }} />
const line = { backgroundColor: color.line, borderRadius: radius.sm, height: 8 } as const

/** Corner of the frame around the found text (SheetOcr): two 1 px sides, 8x8. */
const Corner = ({ at }: { at: 'tl' | 'tr' | 'bl' | 'br' }) => (
  <View
    pointerEvents="none"
    style={{
      borderColor: color.ink,
      height: 8,
      position: 'absolute',
      width: 8,
      ...(at[0] === 't' ? { borderTopWidth: 1, top: -1 } : { borderBottomWidth: 1, bottom: -1 }),
      ...(at[1] === 'l' ? { borderLeftWidth: 1, left: -1 } : { borderRightWidth: 1, right: -1 }),
    }}
  />
)

/** SheetOcr: the image is being read. A 1.8 s scan line, a frame around the found text, Address/Ticker rows (no value yet). */
export function OcrBody({ onCancel }: { onCancel: () => void }) {
  return (
    <Body>
      <View accessibilityLabel={t('overlay.ocr.alt')} accessible style={{ backgroundColor: color.bg200, borderColor: color.line, borderWidth: 1, gap: 10, height: 132, overflow: 'hidden', padding: space[4] }}>
        <View style={[line, { width: 96 }]} />
        <View style={[line, { width: '100%' }]} />
        <View style={[line, { width: '70%' }]} />
        <View style={{ alignSelf: 'flex-start', paddingHorizontal: space[2], paddingVertical: space[1] }}>
          <View style={[line, { height: 12, marginVertical: 4, width: 168 }]} />
          <Corner at="tl" /><Corner at="tr" /><Corner at="bl" /><Corner at="br" />
        </View>
        <ScanLine opacity={1} seconds={1.8} />
      </View>
      <Text style={{ marginTop: 20 }} variant="heading">{t('overlay.ocr.title')}</Text>
      <Text style={{ marginTop: space[1] }} tone="inkMuted" variant="bodySm">{t('overlay.ocr.body')}</Text>
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[4] }}>
        {(['overlay.ocr.address', 'overlay.ocr.ticker'] as const).map((k) => (
          <View key={k} style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', height: 44, justifyContent: 'space-between' }}>
            <Text tone="inkFaint" variant="label">{t(k)}</Text>
            <Bar w={72} />
          </View>
        ))}
      </View>
      <View style={{ marginTop: space[4] }}>
        <Button label={t('overlay.cancel')} onPress={onCancel} testID="overlay-ocr-cancel" variant="secondary" />
      </View>
    </Body>
  )
}

/** SheetNotFound / SheetOffline: title, explanation, one button. */
export function MessageBody({ title, body, action }: { title: string; body: string; action: { label: string; onPress: () => void; testID?: string } }) {
  return (
    <Body>
      <Text variant="heading">{title}</Text>
      <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{body}</Text>
      <View style={{ marginTop: 20 }}>
        <Button label={action.label} onPress={action.onPress} testID={action.testID} />
      </View>
    </Body>
  )
}

/** Examples of what SCRY reads (formats, not data). */
const EXAMPLES = ['7xKp…9fQa', '$QUILL', 'pump.fun/coin/…', 'solscan.io/tx/…']

/** SheetEmpty: what SCRY reads, format examples, manual entry of an address or ticker. */
export function EmptyBody({ assist, hint, onSubmit }: { assist: boolean; hint?: string; onSubmit: (text: string) => void }) {
  const [text, setText] = useState('')
  const value = text.trim()
  const submit = () => { if (value) onSubmit(value) }
  return (
    <Body>
      <Text variant="heading">{t('overlay.empty.title')}</Text>
      <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{hint ?? t(assist ? 'overlay.empty.assist' : 'overlay.empty.hint')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2], marginTop: space[4] }}>
        {EXAMPLES.map((x) => (
          <View key={x} style={{ backgroundColor: color.bg200, borderRadius: radius.sm, paddingHorizontal: space[2], paddingVertical: space[1] }}>
            <Text tone="inkMuted" variant="data">{x}</Text>
          </View>
        ))}
      </View>
      <Text style={{ marginTop: 20 }} tone="inkFaint" variant="label">{t('overlay.empty.input_label')}</Text>
      <TextInput
        accessibilityLabel={t('overlay.empty.input_label')}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setText}
        onSubmitEditing={submit}
        placeholder={t('overlay.empty.placeholder')}
        placeholderTextColor={color.inkFaint}
        returnKeyType="go"
        style={{ borderColor: color.lineStrong, borderRadius: radius.md, borderWidth: 1, color: color.ink, fontFamily: font.monoRegular, fontSize: 16, height: 48, marginTop: space[2], paddingHorizontal: space[4] }}
        testID="overlay-manual-input"
        value={text}
      />
      <View style={{ marginTop: space[2] }}>
        <Button disabled={!value} label={t('overlay.empty.go')} onPress={submit} testID="overlay-manual-go" />
      </View>
    </Body>
  )
}

const initial = (s: string) => (s.replace(/^\$/, '').charAt(0) || '–').toUpperCase()

/** Target pick row: the caption and the kind badge come from Target; address/symbol are resolve fields. */
function targetRow(x: Target) {
  switch (x.kind) {
    case 'token': return { title: tokenTitle({ symbol: x.symbol ?? '', name: x.name ?? '', mint: x.mint }), sub: ellipsify(x.mint) }
    case 'wallet': return { title: t('overlay.target.wallet'), sub: ellipsify(x.address) }
    case 'ticker': return { title: `$${x.symbol}`, sub: undefined }
    case 'rwa': return { title: x.query, sub: undefined }
  }
}

/** SheetFound / SheetTx: title and a list of targets, each with avatar, name, kind badge, caption, chevron. */
export function ChooseBody({ title, body, targets, onPick }: { title: string; body?: string; targets: Target[]; onPick: (x: Target) => void }) {
  return (
    <Body>
      <Text variant="heading">{title}</Text>
      {body ? <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{body}</Text> : null}
      <View style={{ borderBottomColor: color.line, borderBottomWidth: 1, marginTop: space[4] }}>
        {targets.map((x) => {
          const row = targetRow(x)
          const kind = t(`overlay.target.${x.kind}`)
          return (
            <Pressable
              accessibilityLabel={`${row.title}, ${kind}`}
              accessibilityRole="button"
              key={targetKey(x)}
              onPress={() => onPick(x)}
              style={{ alignItems: 'center', borderTopColor: color.line, borderTopWidth: 1, flexDirection: 'row', gap: space[3], height: 68 }}
              testID="overlay-target"
            >
              <View style={{ alignItems: 'center', backgroundColor: color.bg200, borderColor: color.line, borderRadius: 20, borderWidth: 1, height: 40, justifyContent: 'center', width: 40 }}>
                <Text tone="inkMuted" variant="data">{initial(row.title)}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
                  <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: font.semibold }}>{row.title}</Text>
                  <OutlineBadge><Text tone="inkMuted" variant="label">{kind}</Text></OutlineBadge>
                </View>
                {row.sub ? <Text numberOfLines={1} tone="inkMuted" variant="data">{row.sub}</Text> : null}
              </View>
              <Icon name="chevron" size={16} tone="inkFaint" />
            </Pressable>
          )
        })}
      </View>
      <View style={{ marginTop: space[4] }}><CoinGeckoAttribution variant="footer" /></View>
    </Body>
  )
}
