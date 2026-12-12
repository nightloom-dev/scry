// Чистая логика учебной тревоги §8.2: статусы, опрос (A-18: без FCM), локальный звонок, итог.
import type { DrillResponse, DrillSetupResponse } from '@scry/shared'
import { formatUsd } from '../../../lib/format'
import { t } from '../../../lib/i18n'
import type { AlarmPayload } from '../../../../modules/scry-native'

export const POLL_MS = 2000
export const POLL_TIMEOUT_MS = 5 * 60_000
export const POLL_TIMEOUT_MSG = 'drill poll timeout'
export const isPollTimeout = (e: unknown) => e instanceof Error && e.message === POLL_TIMEOUT_MSG
/** Учебная тревога — всегда devnet (§8.2). */
export const DRILL_CLUSTER = 'devnet' as const

export const isTerminal = (s: DrillResponse['status']) => s === 'executed' || s === 'failed'

/** Опрос GET /v1/drill/{id} до executed/failed; пока ответа нет — продолжаем. */
export const pollInterval = (d: DrillResponse | undefined, failed = false): number | false => (failed || (d && isTerminal(d.status)) ? false : POLL_MS)

/** Звонок и Explorer — только когда есть подтверждённая транзакция исполнения. */
export const isDone = (d: DrillResponse | undefined): d is DrillResponse & { executionTx: string } =>
  d?.status === 'executed' && !!d.executionTx

/** Итог «saved per $100» — null, пока сервер не посчитал. */
export const savedLine = (d: DrillResponse) => (d.savedPer100Usd === null ? null : t('drill.saved', { usd: formatUsd(d.savedPer100Usd) }))

export type StepState = 'done' | 'active' | 'open' | 'todo' | 'failed'

/** Четыре шага «Drill running» (Running, Triggered, Executed, Red Phone) по статусу сервера; макет RugDrill. */
export function runSteps(status: DrillResponse['status']): [StepState, StepState, StepState, StepState] {
  if (status === 'ready' || status === 'running') return ['active', 'todo', 'todo', 'todo']
  if (status === 'failed') return ['done', 'done', 'failed', 'todo']
  // triggered, executed: обнаружено, выход отправлен; звонок и итог — когда isDone
  return ['done', 'done', 'active', 'todo']
}

/** Локальный звонок вместо FCM (A-18): полезная нагрузка как у AlarmPush. */
export function alarmPayload(setup: DrillSetupResponse, d: DrillResponse & { executionTx: string }): AlarmPayload {
  const saved = savedLine(d)
  return {
    incidentId: d.incidentId ?? `drill-${d.id}`,
    level: '3',
    mint: setup.mint,
    symbol: setup.symbol,
    reason: t('drill.alarm.reason'),
    status: 'auto_executed',
    statusText: saved ? `${t('drill.alarm.status')} · ${saved}` : t('drill.alarm.status'),
    tts: t('drill.alarm.tts', { symbol: setup.symbol }),
    signature: d.executionTx,
    cluster: DRILL_CLUSTER,
    drill: '1',
  }
}
