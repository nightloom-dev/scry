import type { XrayTokenResponse } from '@scry/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { View } from 'react-native'

import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { SGT_QUERY_KEY } from '@/features/wallet/data-access/sgt-query'
import { isClientError, isSessionExpired } from '@/lib/api/client'
import { api, secureTokenStore } from '@/lib/api/secure-store'
import { ComputedBySCRY } from '@/lib/attribution'
import { t } from '@/lib/i18n'
import { Button } from '@/lib/ui/button'
import { Text } from '@/lib/ui/text'
import { font, space } from '@/lib/ui/tokens'
import { RADAR_LABELS, castVote, hasSgt, radarNote, radarSummaryText, radarTotal, shouldSendVote, type RadarLabel } from '../util/radar'

/** Crowd Radar §9.2 (TokenCard): заголовок + число голосов, сводка, кнопки голоса (с числом) — любому вошедшему; без SGT голос не взвешен (ADR-0019). */
export function RadarBlock({ mint, radar }: { mint: string; radar: NonNullable<XrayTokenResponse['radar']> }) {
  const qc = useQueryClient()
  const { account, busy, connect } = useWalletSession()
  const sgt = useQuery({ queryKey: SGT_QUERY_KEY, queryFn: () => hasSgt(secureTokenStore) })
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

  const note = radarNote({ signedIn: !!account, sgt: sgt.data, voted: !!voted, weighted })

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
      {note ? <Text style={{ marginTop: space[2] }} tone="inkFaint" variant="bodySm">{t(note === 'hint' ? 'xray.radar.no_sgt_hint' : 'xray.radar.unweighted')}</Text> : null}
      {vote.isError ? (
        <View style={{ gap: space[2], marginTop: space[2] }}>
          <Text tone="inkMuted" variant="bodySm">{t(isSessionExpired(vote.error) ? 'xray.radar.session_expired' : 'xray.radar.vote_failed')}</Text>
          {isSessionExpired(vote.error) ? (
            <Button disabled={vote.isPending || busy} label={t('sign.sign_in')} onPress={() => void connect().then(() => vote.mutate(vote.variables!))} testID="xray-vote-signin" variant="secondary" />
          ) : !isClientError(vote.error) ? (
            <Button disabled={vote.isPending} label={t('ui.try_again')} onPress={() => vote.mutate(vote.variables!)} testID="xray-vote-retry" variant="secondary" />
          ) : null}
        </View>
      ) : null}
    </View>
  )
}
