import type { DrillResponse } from '@scry/shared'
import { useRouter, type Href } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { useNet } from '@/features/cluster/data-access/use-net'
import { useGuards } from '@/features/guard/data-access/use-guards'
import { useRedPhoneGate } from '@/features/onboarding/data-access/use-red-phone-gate'
import { redPhoneMissing } from '@/features/onboarding/util/onboarding'
import { useWalletSession } from '@/features/wallet/data-access/use-wallet-session'
import { apiEnv } from '@/lib/api/client'
import { formatError, retryInText } from '@/lib/format'
import { t } from '@/lib/i18n'
import { useRecentScans } from '@/lib/recent-scans'
import { isArmed, isDone, isTerminal } from '../util/drill'
import { limitLeftMs, redPhoneNote, setupPhase, shouldAutoStart, shouldStartSetup, tourResult, tourView, type RunPhase, type StartPhase, type TourAction, type TourFacts, type TourResult } from '../util/judge-tour'
import { clearDrillSession, finishTour, resetTour, startTour, useDrillSession, useTourRecord } from './drill-session'
import { useDrillSetup, useDrillStart, useSetupRunning, useStartRunning } from './use-drill'

/** Seconds tick while something on screen counts time. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])
  return now
}

export type DrillProbe = { data?: DrillResponse; timeout: boolean }

/** Everything the Judge Tour shows: step view, timer, a text per step when the default does not apply, and the action handler. */
export function useJudgeTour() {
  const router = useRouter()
  const { account, busy, connect } = useWalletSession()
  const wallet = account?.address
  const devnet = useNet() === 'devnet'
  const { setCluster } = useAppCluster()
  const rp = useRedPhoneGate()
  const session = useDrillSession(wallet)
  const record = useTourRecord()
  const scans = useRecentScans()
  const setup = useDrillSetup()
  const start = useDrillStart(wallet)
  const setupElsewhere = useSetupRunning()
  const startElsewhere = useStartRunning()
  const setupBusy = setup.isPending || setupElsewhere
  const [probe, setProbe] = useState<DrillProbe>({ timeout: false })
  const [sheetAfter, setSheetAfter] = useState(false)
  const sawRunning = useRef(false)
  const autoStarted = useRef<string | null>(null)
  const onProbe = useCallback((p: DrillProbe) => {
    if (p.data && !isTerminal(p.data.status)) sawRunning.current = true
    setProbe(p)
  }, [])

  const finished = !!record?.finishedAt
  const startedAt = session?.startedAt
  const guards = useGuards(!!session && !finished)
  const armed = !!session && isArmed(guards.data?.guards, session.setup.mint)
  const waitedMs = (at: number | undefined, now: number) => (at ? now - at : 0)
  const rateLimited = setup.isError && limitLeftMs(setup.error, 0) !== null
  const now = useNow((!!record && !finished) || setupBusy || rateLimited)
  const limitLeft = setup.isError ? limitLeftMs(setup.error, waitedMs(setup.submittedAt, now)) : null

  const setupState = setupPhase({ hasSession: !!session, pending: setupBusy, error: setup.isError, waitedMs: waitedMs(setup.submittedAt, now), limitLeftMs: limitLeft })
  const startPhase: StartPhase = startedAt ? 'started' : start.isPending ? 'pending' : start.isError ? 'error' : 'idle'
  const run: RunPhase = probe.timeout ? 'timeout' : isDone(probe.data) ? 'done' : probe.data?.status === 'failed' ? 'failed' : startedAt ? 'running' : 'none'
  const scanned = !!record && scans.some((s) => s.kind === 'token' && s.at >= record.startedAt)

  const facts: TourFacts = finished
    ? { wallet: true, devnet: true, scanned: true, setup: 'ready', armed: true, start: 'started', run: 'done' }
    : { wallet: !!wallet, devnet, scanned, setup: setupState, armed, start: startPhase, run }
  const view = tourView(facts)

  // The drill is set up in the background as soon as a wallet is connected, so step 2 is ready when the judge gets there.
  useEffect(() => {
    if (wallet && shouldStartSetup({ wallet: true, devnet, hasSession: !!session, busy: setupBusy, error: setup.isError, finished })) setup.mutate(wallet)
  }, [wallet, devnet, session, setupBusy, setup, finished])

  // Once the server's limit has passed the failed attempt is cleared, which lets the background setup try again.
  useEffect(() => {
    if (limitLeft === 0) setup.reset()
  }, [limitLeft, setup])

  // Start by itself once Buy + Arm is confirmed; a failed start leaves the manual action.
  useEffect(() => {
    const drillId = session?.setup.drillId ?? null
    if (!shouldAutoStart({ current: view.current, start: startPhase, startElsewhere, drillId, lastAutoStarted: autoStarted.current }) || !drillId) return
    autoStarted.current = drillId
    start.mutate(drillId)
  }, [view.current, startPhase, startElsewhere, session, start])

  // A drill started without the tour still gets a timer.
  useEffect(() => {
    if (!record && startedAt) startTour(startedAt)
  }, [record, startedAt])

  useEffect(() => {
    if (isDone(probe.data) && record && !finished) finishTour(tourResult(probe.data, startedAt, Date.now(), sawRunning.current))
  }, [probe.data, record, finished, startedAt])

  const result: TourResult | null = record?.result ?? (isDone(probe.data) ? tourResult(probe.data, startedAt, now, sawRunning.current) : null)
  const elapsedMs = record ? (record.finishedAt ?? now) - record.startedAt : null

  const reason = setup.isError ? formatError(setup.error) : t('tour.note.slow')
  const failedStart = view.states[2] === 'failed'
  const failedRun = view.states[3] === 'failed'
  const limitedNote = (sec: number) => (sec > 3600 ? t('tour.note.limited_long', { when: retryInText(sec) }) : t('tour.note.limited', { min: Math.max(1, Math.ceil(sec / 60)) }))
  const phone = redPhoneNote(view.current, redPhoneMissing(rp.status))
  const step2 =
    !devnet && view.states[1] !== 'done' ? t('tour.note.mainnet')
    : !wallet && view.states[1] !== 'done' ? t(view.current === 0 ? 'tour.note.connect_early' : 'tour.note.no_wallet')
    : setupState === 'limited' ? limitedNote(Math.ceil((limitLeft ?? 0) / 1000))
    : setupState === 'refused' ? t('tour.note.refused', { reason })
    : view.current === 1 && setupState !== 'ready' ? t('tour.note.pending')
    : apiEnv.mock ? t('tour.note.demo')
    : null
  const notes: (string | null)[] = [
    null,
    step2,
    failedStart ? t('tour.note.start_failed', { reason: formatError(start.error) }) : null,
    failedRun ? t('tour.note.run_failed') : phone ? t(phone === 'off' ? 'tour.step.4.no_phone' : 'tour.step.4.partial') : null,
    null,
  ]

  const act = (a: TourAction) => {
    if (a === 'sandbox') {
      startTour()
      router.push('/sandbox?from=judge' as Href)
    } else if (a === 'connect') void connect()
    else if (a === 'switch_devnet') setCluster('solana:devnet')
    else if (a === 'retry_setup' && wallet) {
      setup.reset()
      setup.mutate(wallet)
    } else if (a === 'start' && session) start.mutate(session.setup.drillId)
    else if (a === 'again') {
      clearDrillSession()
      setup.reset()
      start.reset()
      setProbe({ timeout: false })
      sawRunning.current = false
    } else if (a === 'buy_arm') {
      setSheetAfter(false)
      rp.gate(() => router.push('/drill?from=judge' as Href))
    } else if (a === 'result') router.push('/drill?from=judge' as Href)
  }
  const restart = () => {
    resetTour()
    setup.reset()
    start.reset()
    setProbe({ timeout: false })
    sawRunning.current = false
  }
  const hasFailure = view.states.includes('failed')

  return {
    view, notes, result, elapsedMs, busy, act, restart, rp,
    finished: view.current === 5,
    canRestart: !!record && (view.current === 5 || hasFailure),
    hasSession: !!session,
    watching: session && startedAt && !finished ? session.setup : null,
    onProbe,
    openSandbox: () => router.push('/sandbox?from=judge' as Href),
    // Allow from the checklist has no action behind it, so its sheet reads "Done"; the step 2 sheet leads on to Buy + Arm ("Continue").
    sheetAfter,
    allowRedPhone: () => {
      setSheetAfter(true)
      rp.gate(() => {})
    },
    notifOff: phone === 'off',
  }
}

export type JudgeTourState = ReturnType<typeof useJudgeTour>
