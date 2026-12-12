import type { XrayTokenResponse } from '@scry/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from 'heroui-native/button'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { SGT_QUERY_KEY } from '@/lib/api/client'
import { api, secureTokenStore } from '@/lib/api/secure-store'
import { ComputedBySCRY } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { RADAR_LABELS, castVote, hasSgt, radarSummaryText, type RadarLabel } from '../util/radar'

/** Crowd Radar §9.2: сводка всем, кнопки голоса — только владельцам SGT. */
export function RadarBlock({ mint, radar }: { mint: string; radar: NonNullable<XrayTokenResponse['radar']> }) {
  const qc = useQueryClient()
  const sgt = useQuery({ queryKey: SGT_QUERY_KEY, queryFn: () => hasSgt(secureTokenStore) })
  const [voted, setVoted] = useState<RadarLabel>()
  const vote = useMutation({
    mutationFn: (label: RadarLabel) => castVote(api, mint, label).then(() => label),
    onSuccess: (label) => {
      setVoted(label)
      void qc.invalidateQueries({ queryKey: ['xray-token'] })
    },
  })

  return (
    <View className="gap-2" testID="xray-radar">
      <Text className="text-foreground">{radarSummaryText(radar)}</Text>
      <ComputedBySCRY />
      {sgt.data ? (
        <View className="flex-row flex-wrap gap-2">
          {RADAR_LABELS.map((label) => (
            <Button isDisabled={vote.isPending || voted === label} key={label} onPress={() => vote.mutate(label)} size="sm" testID={`xray-vote-${label}`} variant={voted === label ? 'primary' : 'secondary'}>
              <Button.Label>{t(`xray.radar.vote.${label}`)}</Button.Label>
            </Button>
          ))}
        </View>
      ) : null}
      {vote.isError ? <Text className="text-xs text-muted">{t('xray.radar.vote_failed')}</Text> : null}
    </View>
  )
}
