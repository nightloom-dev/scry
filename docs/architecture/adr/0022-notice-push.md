# ADR-0022: Push without a call (L1 quiet, L2 heads-up with exit) and repeated AlarmPush for one incident

- Status: accepted
- Date: 2026-12-12

## Context

Below the call threshold, the detector's action for an incident is a bubble-only update (L1 at Quiet),
a silent notification or a heads-up with an exit button; a call is for L3 at every sensitivity and for
L2 at Combat (the matrix is in `apps/server/src/detector/detector.config.ts`). The contract had only
`AlarmPush`, and `ScryMessagingService` rang (`AlarmController.ring`) on any `type=alarm`, so the server
sent no push for the detector's silent and heads-up actions. The mockup
`docs/design/v2/Notifications.dc.html` (ADR-0021) shows both kinds: "Heads-up with exit · level 2" (title
`$VESSEL · Insiders are selling now`, a second line, buttons `Exit 100%` and `Open`) and
"Quiet · level 1" (notification shade only, no sound).

Second issue: the detector sends an `AlarmPush` with `manual_needed`, and when the keeper confirms a late
auto-exit (up to about 20 s later) it sends a second `AlarmPush` for the same `incidentId` with
`auto_executed`. The second push called `ring` again (a notification with `FLAG_INSISTENT` and a
full-screen intent), and `IncomingAlarmActivity.onNewIntent` called `recreate()`: an answered call with
TTS speech started over.

## Options

1. A field in `AlarmPush` (`ring: '0'|'1'`): a silent push has no `status`, `statusText` or `tts`, so
   those fields would become optional in meaning, and native parsing gets more complex.
2. A new `notice` type in the `Push` union with its own fields; `alarm` stays a call.

## Decision

Option 2. `NoticePush` in `packages/shared/src/api/incidents.ts` (fixture `push.notice.json`):
`type: 'notice'`, `incidentId`, `level: '1'|'2'`, `style: 'quiet'|'headsup'`, `mint`, `symbol`,
`logoUrl?`, `reason` (localized main reason), `detail?` (localized second line), `exit: '0'|'1'` (show
`Exit 100%`), `cluster`, `drill`. All values are strings (FCM data).

App behavior (native, no JS):

- `notice` + `quiet`: channel `scry_quiet` (`IMPORTANCE_LOW`, no sound or vibration), shade only.
  `notice` + `headsup`: channel `scry_headsup` (`IMPORTANCE_HIGH`, default notification sound, no
  full-screen intent). Title `$SYMBOL · reason`, text `detail` plus "Data: CoinGecko". A tap opens
  `scry://incident/{id}`; `exit='1'` on `headsup` adds an `Exit 100%` action with the same exit deep link
  as the call (`exitDeepLink(id, 100)`). Each incident has its own notification id; a repeated `notice`
  for the same incident updates it silently (`setOnlyAlertOnce`).
- An `alarm` for an incident that has a `notice` dismisses the `notice` and rings.
- A repeated `alarm` for an incident that is already ringing or answered does not ring again. The call
  notification is updated with `setOnlyAlertOnce(true)` without restarting the missed-call timer, and an
  open `IncomingAlarmActivity` with the same `incidentId` updates its status and text in place (no
  `recreate`, TTS is not interrupted; after the answer the new `tts` is not read). An `alarm` with a
  different `incidentId` works as before.
- Server: sends `notice` for the detector's silent and heads-up actions; `alarm` only for a call.

## Consequences

- `contract.test.ts` checks the Kotlin copy of `NoticePush` (keys, values, channels) in `NoticeLogic`
  (INV-11, ADR-0010).
- Contract: `NoticePush`; `Push` = `alarm | notice | widget`.
- Code: `NoticeLogic.kt`, `NoticeNotifier.kt`, `NoticeActionActivity.kt`, `IncomingAlarmActivity.kt`,
  `AlarmController.kt` in `scry-native`; `apps/server/src/incidents/notifier.ts` on the server.
- No new dependencies.
