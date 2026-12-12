import type { TokenStatus, XrayTokenResponse } from '@scry/shared'
import { Image, View } from 'react-native'

import { ellipsify, formatPct, formatPrice } from '@/lib/format'
import { TokenStatusBadge } from '@/lib/ui/badge'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'

/** Аватар токена: логотип или круг с первой буквой тикера. */
export function TokenAvatar({ logoUrl, symbol, size = 44 }: { logoUrl: string | null; symbol: string; size?: number }) {
  const box = { borderRadius: size / 2, height: size, width: size } as const
  return logoUrl ? (
    <Image accessibilityIgnoresInvertColors source={{ uri: logoUrl }} style={{ backgroundColor: color.bg200, ...box }} />
  ) : (
    <View style={{ alignItems: 'center', backgroundColor: color.bg200, borderColor: color.line, borderWidth: 1, justifyContent: 'center', ...box }}>
      <Text tone="inkMuted" variant="data">{symbol.charAt(0).toUpperCase()}</Text>
    </View>
  )
}

/** Шапка токена (TokenCard): аватар 44, $SYMBOL + бейдж статуса, «имя · mint», справа цена и 24h. */
export function TokenHeader({ token, status }: { token: XrayTokenResponse['token']; status: TokenStatus }) {
  const change = token.change24hPct
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3] }}>
      <TokenAvatar logoUrl={token.logoUrl} symbol={token.symbol} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[2] }}>
          <Text numberOfLines={1} style={{ flexShrink: 1 }} variant="heading">{`$${token.symbol}`}</Text>
          <TokenStatusBadge status={status} />
        </View>
        <Text numberOfLines={1} tone="inkMuted" variant="data">{`${token.name} · ${ellipsify(token.mint, 4)}`}</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text variant="data">{formatPrice(token.priceUsd)}</Text>
        {change !== null ? <Text tone="inkMuted" variant="label">{`${formatPct(change)} · 24h`}</Text> : null}
      </View>
    </View>
  )
}
