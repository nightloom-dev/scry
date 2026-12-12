import type { XrayTokenResponse } from '@scry/shared'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { useSignBundle } from '@/features/wallet/data-access/use-sign-bundle'
import { useSignLocks } from '@/features/wallet/data-access/use-sign-lock'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { outcomeKey } from '@/features/wallet/util/sign-bundle'
import { ConfirmRetry } from '@/features/wallet/ui/confirm-retry'
import { PendingExplorerLink } from '@/features/wallet/ui/pending-explorer-link'
import { SignErrorText } from '@/features/wallet/ui/sign-error-text'
import { api } from '@/lib/api/secure-store'
import { formatError } from '@/lib/format'
import { t } from '@/lib/i18n'
import { TIP_AMOUNTS, flagAgeSec, prepareTip, savingFlags, showHeldLock, tipLockId, type TipAmount } from '../util/skr-tip'

/** §9.4–9.5: чаевые SKR на подтверждённый флаг (10/50/100). Замок `tip:<flagId>` — тот же механизм, что у денег (A-60). */
export function SkrTip({ radar }: { radar: NonNullable<XrayTokenResponse['radar']> }) {
  const flags = savingFlags(radar)
  const { account } = useWalletSession()
  const sign = useSignBundle()
  const { locks, net, begin } = useSignLocks(flags.map((f) => tipLockId(f.id)), sign)
  const [active, setActive] = useState<string>()
  const prep = useMutation({
    mutationFn: async ({ flagId, amount }: { flagId: string; amount: TipAmount }) => {
      const bundle = await prepareTip(api, flagId, amount)
      begin([tipLockId(flagId)])
      setActive(flagId)
      sign.mutate(bundle)
    },
  })
  if (!flags.length || !account) return null
  const busy = prep.isPending || sign.isPending
  return (
    <View className="gap-3" testID="skr-tip">
      {flags.map((f) => {
        const lock = locks[tipLockId(f.id)]
        const mine = active === f.id
        return (
          <View className="gap-2" key={f.id}>
            <Text className="text-foreground">{t('skr.tip.title', { ago: flagAgeSec(f.confirmedAt, Date.now()) })}</Text>
            <View className="flex-row flex-wrap gap-2">
              {TIP_AMOUNTS.map((amount) => (
                <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || !!lock }} className="rounded-2xl bg-neutral-900 px-4 py-2 dark:bg-white" disabled={busy || !!lock} key={amount} onPress={() => prep.mutate({ flagId: f.id, amount })} testID={`skr-tip-${f.id}-${amount}`}>
                  <Text className="font-bold text-white dark:text-black">{t('skr.tip.amount', { amount })}</Text>
                </Pressable>
              ))}
            </View>
            {lock && showHeldLock(lock, mine, sign) ? (
              <>
                <Text className="text-muted">{t('sign.pending')}</Text>
                <PendingExplorerLink address={account.address} lock={{ ...lock, cluster: net }} />
              </>
            ) : null}
            {mine && sign.isPending ? <Text className="text-muted">{t('trade.signing')}</Text> : null}
            {mine && sign.isError ? <SignErrorText error={sign.error} /> : null}
            {mine && sign.data ? (
              <>
                <Text className="text-foreground">{t(outcomeKey(sign.data, 'skr.tip'))}</Text>
                <ConfirmRetry prefix="skr.tip" sign={sign} />
                <PendingExplorerLink address={account.address} sign={sign} />
              </>
            ) : null}
          </View>
        )
      })}
      {prep.isError ? <Text className="text-red-700 dark:text-red-400">{t('trade.failed_msg', { msg: formatError(prep.error) })}</Text> : null}
    </View>
  )
}
