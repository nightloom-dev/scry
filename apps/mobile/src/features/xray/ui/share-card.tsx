import Ionicons from '@expo/vector-icons/Ionicons'
import type { Verdict } from '@scry/shared'
import { Button } from 'heroui-native/button'
import { type ComponentRef, type Ref, useRef } from 'react'
import { Alert, Text, View } from 'react-native'
import { captureRef } from 'react-native-view-shot'

import { ScryNative } from '../../../../modules/scry-native'
import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { topFacts } from '../util/xray-card'

// §4.11: PNG 1080x1350. Карточка рисуется в 360x450 dp (вне экрана), captureRef масштабирует до пикселей.
const PX = { width: 1080, height: 1350 }
const grey = { fontSize: 11, color: '#737373' }
const fixed = { allowFontScaling: false } as const

/** Светлая карточка; атрибуция — тексты (§4.13), логотип CoinGecko ждёт scry-0ow.18. */
function Card({ name, receiptUrl, ref, verdict }: { name: string; receiptUrl?: string; ref: Ref<ComponentRef<typeof View>>; verdict: Verdict }) {
  const lv = LEVEL_VIEW[verdict.level]
  return (
    <View collapsable={false} importantForAccessibility="no-hide-descendants" pointerEvents="none" ref={ref} style={{ position: 'absolute', left: -2000, top: 0, width: 360, height: 450, backgroundColor: '#ffffff', padding: 24, gap: 14 }}>
      <Text {...fixed} numberOfLines={1} style={{ fontSize: 22, fontWeight: '700', color: '#171717' }}>{name}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons color={lv.color} name={lv.icon} size={36} />
        <Text {...fixed} style={{ fontSize: 32, fontWeight: '800', color: lv.color }}>{t(lv.labelKey)}</Text>
      </View>
      <Text {...fixed} numberOfLines={2} style={{ fontSize: 15, color: '#171717' }}>{t(verdict.headline)}</Text>
      <View style={{ gap: 8 }}>
        {topFacts(verdict.facts).map((f) => (
          <Text {...fixed} key={f.rule} numberOfLines={2} style={{ fontSize: 14, color: '#404040' }}>{`• ${t(f.title)}`}</Text>
        ))}
      </View>
      <View style={{ flex: 1 }} />
      <Text {...fixed} style={grey}>{t('xray.share.checked_at', { at: verdict.dataAsOf })}</Text>
      {receiptUrl ? <Text {...fixed} style={grey}>{t('xray.share.receipt', { url: receiptUrl })}</Text> : null}
      <Text {...fixed} style={grey}>{t('attribution.computed_by_scry')}</Text>
      <Text {...fixed} style={grey}>{t('attribution.coingecko')}</Text>
    </View>
  )
}

/** Кнопка «Share card»: оффскрин-карточка -> PNG -> системный share. receiptUrl — только если квитанция сохранена. */
export function ShareCardButton({ name, receiptUrl, verdict }: { name: string; receiptUrl?: string; verdict: Verdict }) {
  const ref = useRef<ComponentRef<typeof View>>(null)
  const share = async () => {
    try {
      const uri = await captureRef(ref, { ...PX, format: 'png', result: 'tmpfile' })
      // title — заголовок чузера (его ждёт e2e AC-26); text — ссылка на квитанцию, если сохранена (ADR-0020).
      // PNG не удаляем: получатель читает URI асинхронно, снимки чистит сам view-shot.
      await ScryNative.shareImage(uri, { title: t('xray.share.button'), text: receiptUrl ? t('xray.share.receipt', { url: receiptUrl }) : undefined })
    } catch (e) {
      // В release причину видно только в logcat (ReactNativeJS): captureRef и shareAsync отвечают разными кодами (scry-9t0.39).
      console.warn(`share card failed: ${e instanceof Error ? e.message : String(e)}`)
      Alert.alert(t('xray.share.failed'))
    }
  }
  return (
    <>
      <Card name={name} receiptUrl={receiptUrl} ref={ref} verdict={verdict} />
      <Button onPress={() => void share()} testID="xray-share-card" variant="secondary"><Button.Label>{t('xray.share.button')}</Button.Label></Button>
    </>
  )
}
