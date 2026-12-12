import { t } from '@/lib/i18n'
import { ActionTile } from '@/lib/ui/action-tile'
import { useSaveReceipt } from '../data-access/use-receipts'
import { NEEDS_WALLET } from '../util/receipts'

/** §4.6 п.4: «Save receipt» — POST /v1/receipts, хэш уходит в локальный список (History). Итог — текстом через onNotice. */
export function SaveReceiptButton({ verdictId, onNotice, compact }: { verdictId: string; onNotice?: (text: string, danger?: boolean) => void; compact?: boolean }) {
  const save = useSaveReceipt()
  const press = () =>
    save.mutate(verdictId, {
      onSuccess: () => onNotice?.(t('receipt.saved')),
      onError: (e) => onNotice?.(t(e.message === NEEDS_WALLET ? NEEDS_WALLET : 'receipt.error'), true),
    })
  return <ActionTile shortLabel={compact ? t('xray.action.receipt_short') : undefined} disabled={save.isPending} icon="receipt" label={t('receipt.save')} onPress={press} testID="xray-save-receipt" />
}
