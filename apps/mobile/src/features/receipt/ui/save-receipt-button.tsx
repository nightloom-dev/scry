import { Button } from 'heroui-native/button'
import { Text } from 'react-native'

import { t } from '@/lib/i18n'
import { useSaveReceipt } from '../data-access/use-receipts'
import { NEEDS_WALLET } from '../util/receipts'

/** §4.6 п.4: «Save receipt» — POST /v1/receipts, хэш уходит в локальный список (History). */
export function SaveReceiptButton({ verdictId }: { verdictId: string }) {
  const save = useSaveReceipt()
  return (
    <>
      <Button isDisabled={save.isPending} onPress={() => save.mutate(verdictId)} testID="xray-save-receipt" variant="secondary">
        <Button.Label>{t('receipt.save')}</Button.Label>
      </Button>
      {save.isSuccess ? <Text className="text-muted">{t('receipt.saved')}</Text> : null}
      {save.isError ? <Text className="text-red-700 dark:text-red-400">{t(save.error.message === NEEDS_WALLET ? NEEDS_WALLET : 'receipt.error')}</Text> : null}
    </>
  )
}
