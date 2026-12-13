import type { XrayTokenResponse } from '@scry/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { api } from '@/lib/api/secure-store'
import { ComputedBySCRY } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Text } from '@/lib/ui/text'
import { font, space } from '@/lib/ui/tokens'
import { RADAR_LABELS, castVote, radarSummaryText, radarTotal, shouldSendVote, type RadarLabel } from '../util/radar'

/** Crowd Radar §9.2 (TokenCard): заголовок + число голосов, сводка, кнопки голоса (с числом) — любому вошедшему; без SGT голос не взвешен (ADR-0019). */
export function RadarBlock({ mint, radar }: { mint: string; radar: NonNullable<XrayTokenResponse['radar']> }) {
  const qc = useQueryClient()
  const { account } = useWalletSession()
  const [voted, setVoted] = useState<RadarLabel>()
  const [weighted, setWeighted] = useState(true)
  const vote = useMutation({
    mutationFn: (label: RadarLabel) => castVote(api, mint, label).then((r) => ({ label, weighted: r.weighted })),
    onSuccess: ({ label, weighted }) => {
      setVoted(label)
      setWeighted(weighted)
      void qc.invalidateQueries({ queryKey: ['xray-token', mint] })
      void qc.invalidateQueries({ queryKey: ['xray-token-deep', mint] })
    },
  })

  return (
    <View testID="xray-radar">
      <View style={{ alignItems: 'center', flexDirection: 'row', height: 16, justifyContent: 'space-between' }}>
        <Text tone="inkFaint" variant="label">{t('xray.radar.title')}</Text>
        <Text tone="inkFaint" variant="label">{t('xray.radar.votes', { n: radarTotal(radar) })}</Text>
      </View>
      <Text style={{ fontFamily: font.semibold, marginTop: space[2] }}>{radarSummaryText(radar)}</Text>
      <View style={{ marginTop: space[2] }}>
        <ComputedBySCRY />
      </View>
      {account ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2], marginTop: space[3] }}>
          {RADAR_LABELS.map((label) => (
            <View key={label} style={{ flexBasis: '48%', flexGrow: 1 }}>
              <Button
                disabled={vote.isPending}
                selected={voted === label}
                label={`${t(`xray.radar.vote.${label}`)} · ${radar.votes[label]}`}
                onPress={() => shouldSendVote(label, voted) && vote.mutate(label)}
                testID={`xray-vote-${label}`}
                variant={voted === label ? 'primary' : 'secondary'}
              />
            </View>
          ))}
        </View>
      ) : null}
      {voted ? <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t('xray.radar.voted', { label: t(`xray.radar.vote.${voted}`) })}</Text> : null}
      {voted && !weighted ? <Text style={{ marginTop: space[2] }} tone="inkFaint" variant="bodySm">{t('xray.radar.unweighted')}</Text> : null}
      {vote.isError ? <Text style={{ marginTop: space[2] }} tone="inkMuted" variant="bodySm">{t('xray.radar.vote_failed')}</Text> : null}
    </View>
  )
}
