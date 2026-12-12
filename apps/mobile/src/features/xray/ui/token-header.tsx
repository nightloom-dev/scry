import type { TokenStatus, XrayTokenResponse } from '@scry/shared'
import { Image, View } from 'react-native'

import { ellipsify, formatPct, formatPrice } from '@/lib/format'
import { TokenStatusBadge } from '@/lib/ui/badge'
import { Text } from '@/lib/ui/text'
import { color, space } from '@/lib/ui/tokens'

/** Шапка токена (TokenCard): аватар 44, $SYMBOL + бейдж статуса, «имя · mint», справа цена и 24h. */
export function TokenHeader({ token, status }: { token: XrayTokenResponse['token']; status: TokenStatus }) {
  const change = token.change24hPct
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', gap: space[3] }}>
      {token.logoUrl ? (
        <Image accessibilityIgnoresInvertColors source={{ uri: token.logoUrl }} style={{ backgroundColor: color.bg200, borderRadius: 22, height: 44, width: 44 }} />
      ) : (
        <View style={{ alignItems: 'center', backgroundColor: color.bg200, borderColor: color.line, borderRadius: 22, borderWidth: 1, height: 44, justifyContent: 'center', width: 44 }}>
          <Text tone="inkMuted" variant="data">{token.symbol.charAt(0).toUpperCase()}</Text>
        </View>
      )}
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
