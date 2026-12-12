import Ionicons from '@expo/vector-icons/Ionicons'
import type { Verdict } from '@scry/shared'
import * as Sharing from 'expo-sharing'
import { Button } from 'heroui-native/button'
import { type ComponentRef, useRef } from 'react'
import { Alert, Text, View } from 'react-native'
import { captureRef, releaseCapture } from 'react-native-view-shot'

import { t } from '@/lib/i18n'
import { LEVEL_VIEW } from '@/lib/level-view'
import { topFacts } from '../util/xray-card'

// §4.11: PNG 1080x1350. Карточка рисуется в 360x450 dp (вне экрана), captureRef масштабирует до пикселей.
const PX = { width: 1080, height: 1350 }
const grey = { fontSize: 11, color: '#737373' }

/** Светлая карточка; атрибуция — тексты (§4.13), логотип CoinGecko ждёт scry-0ow.18. */
function Card({ name, verdict, receiptUrl }: { name: string; verdict: Verdict; receiptUrl?: string }) {
  const lv = LEVEL_VIEW[verdict.level]
  return (
    <View collapsable={false} style={{ position: 'absolute', left: -2000, top: 0, width: 360, height: 450, backgroundColor: '#ffffff', padding: 24, gap: 14 }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: '#171717' }}>{name}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons color={lv.color} name={lv.icon} size={36} />
        <Text style={{ fontSize: 32, fontWeight: '800', color: lv.color }}>{t(lv.labelKey)}</Text>
      </View>
      <Text style={{ fontSize: 15, color: '#171717' }}>{t(verdict.headline)}</Text>
      <View style={{ gap: 8 }}>
        {topFacts(verdict.facts).map((f) => (
          <Text key={f.rule} numberOfLines={2} style={{ fontSize: 14, color: '#404040' }}>{`• ${t(f.title)}`}</Text>
        ))}
      </View>
      <View style={{ flex: 1 }} />
      <Text style={grey}>{t('xray.share.checked_at', { at: verdict.dataAsOf })}</Text>
      {receiptUrl ? <Text style={grey}>{t('xray.share.receipt', { url: receiptUrl })}</Text> : null}
      <Text style={grey}>{t('attribution.computed_by_scry')}</Text>
      <Text style={grey}>{t('attribution.coingecko')}</Text>
    </View>
  )
}

/** Кнопка «Share card»: оффскрин-карточка -> PNG -> системный share. receiptUrl — только если квитанция сохранена. */
export function ShareCardButton({ name, receiptUrl, verdict }: { name: string; receiptUrl?: string; verdict: Verdict }) {
  const ref = useRef<ComponentRef<typeof View>>(null)
  const share = async () => {
    let uri: string | undefined
    try {
      uri = await captureRef(ref, { ...PX, format: 'png', result: 'tmpfile' })
      // expo-sharing не принимает текст; ссылка на квитанцию напечатана в самой карточке и в заголовке диалога.
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: receiptUrl ?? name })
    } catch {
      Alert.alert(t('xray.share.failed'))
    } finally {
      if (uri) releaseCapture(uri)
    }
  }
  return (
    <>
      <View collapsable={false} pointerEvents="none" ref={ref}>
        <Card name={name} receiptUrl={receiptUrl} verdict={verdict} />
      </View>
      <Button onPress={() => void share()} testID="xray-share-card" variant="secondary"><Button.Label>{t('xray.share.button')}</Button.Label></Button>
    </>
  )
}
