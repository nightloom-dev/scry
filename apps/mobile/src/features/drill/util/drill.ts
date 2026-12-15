// Pure drill logic: statuses, polling (no FCM), the local call, the result.
import type { DrillResponse, DrillSetupResponse, Guard } from '@scry/shared'
import { formatUsd } from '../../../lib/format'
import { t } from '../../../lib/i18n'
import type { AlarmPayload } from '../../../../modules/scry-native'

export const POLL_MS = 2000
export const POLL_TIMEOUT_MS = 5 * 60_000
export const POLL_TIMEOUT_MSG = 'drill poll timeout'
export const isPollTimeout = (e: unknown) => e instanceof Error && e.message === POLL_TIMEOUT_MSG
/** The drill always runs on devnet. */
export const DRILL_CLUSTER = 'devnet' as const

export const isTerminal = (s: DrillResponse['status']) => s === 'executed' || s === 'failed'

/** Polls GET /v1/drill/{id} until executed/failed; keeps going while there is no response. */
export const pollInterval = (d: DrillResponse | undefined, failed = false): number | false => (failed || (d && isTerminal(d.status)) ? false : POLL_MS)

/** The call and Explorer link need a confirmed execution transaction. */
export const isDone = (d: DrillResponse | undefined): d is DrillResponse & { executionTx: string } =>
  d?.status === 'executed' && !!d.executionTx

/** The saved-per-$100 line: null until the server has computed it. */
export const savedLine = (d: DrillResponse) => (d.savedPer100Usd === null ? null : t('drill.saved', { usd: formatUsd(d.savedPer100Usd) }))

export type StepState = 'done' | 'active' | 'open' | 'todo' | 'failed'

/** The four "Drill running" steps (Running, Triggered, Executed, Red Phone) derived from the server status. */
export function runSteps(status: DrillResponse['status']): [StepState, StepState, StepState, StepState] {
  if (status === 'ready' || status === 'running') return ['active', 'todo', 'todo', 'todo']
  if (status === 'failed') return ['done', 'done', 'failed', 'todo']
  // triggered, executed: detected, exit sent; the call and the result come when isDone
  return ['done', 'done', 'active', 'todo']
}

/** Local call instead of FCM: the payload has the same shape as AlarmPush. */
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

/** Buy amount in Drill: the server gives the wallet 0.05 devnet SOL (DRIP_LAMPORTS); presets stay below the drip with room for fees. */
export const DRILL_AMOUNT = { unit: 'SOL', presets: [0.01, 0.02, 0.04], value: 0.02 } as const

/** Start is available only when the server already sees an armed Guard on the drill token (otherwise 409 drill_not_armed). */
export const isArmed = (guards: readonly Guard[] | undefined, mint: string) => !!guards?.some((g) => g.mint === mint && g.status === 'ARMED' && g.cluster === 'devnet')

/** Seconds from Start to the liquidity pull, from the response timeline; null if there is no such event. */
export const pullSeconds = (d: DrillResponse) => d.timeline.find((e) => e.kind === 'lp_removed')?.t ?? null

/** What would be left of $100 after 5 minutes without Escape Hatch in the recorded incident (savedPer100Usd is the loss per $100). */
export const withoutHatchUsd = (d: DrillResponse) => (d.savedPer100Usd === null ? null : Math.max(0, 100 - d.savedPer100Usd))

/**
 * What the record shows when it has no price after the pull (savedPer100Usd is null, so no "saved" figure exists): the share of
 * liquidity that left. With all of it gone, the text adds that after the pull $100 of the token had no buyer; a partial pull does not
 * support that claim. It says nothing about an exit: one that reacts to a full drain meets an empty pool too.
 */
export const recordedNote = (d: DrillResponse): { key: string; params: { pct: number } } | null => {
  const pct = d.savedPer100Usd === null ? d.timeline.find((e) => e.kind === 'lp_removed')?.text.params?.pct : undefined
  return typeof pct === 'number' && pct > 0 ? { key: pct >= 100 ? 'drill.result.recorded_all' : 'drill.result.recorded', params: { pct } } : null
}
