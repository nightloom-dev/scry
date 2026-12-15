# ADR-0023: Shield widget as native RemoteViews; Quick Settings tile and ClipboardProbeActivity

- Status: accepted
- Date: 2026-12-12

## Context

The home-screen widget shows the number of active guards, the monitoring link (time of the last
heartbeat) and the latest critical event. It is updated by an FCM push with `type=widget` (`WidgetPush`
is already in the contract) and by `updatePeriodMillis` every 30 minutes. The planned stack named
`react-native-android-widget`, with its Expo 58 compatibility unverified. The Quick Settings tile opens
`ClipboardProbeActivity` on a tap and `MainActivity` (shields) on a long press. None of the widget, the
tile or `ClipboardProbeActivity` existed in code. Mockups: `docs/design/v2/Widget.dc.html` and
`Tile.dc.html` (ADR-0021).

## Options

1. `react-native-android-widget`: the widget is drawn by JS code in a headless task. A new dependency
   with unverified compatibility, and a JS start for three lines of text.
2. `AppWidgetProvider` and `RemoteViews` in `scry-native` (platform APIs, no dependencies), with native
   data loading.

## Decision

Option 2.

- **Widget**: `ScryWidgetProvider` (`scry-native`, declared in the module manifest), laid out after the
  Widget mockup with the token colors (ADR-0021). RemoteViews use the system font: Geist is not
  available in RemoteViews without rasterizing, which is acceptable. Data lives in the widget's
  `SharedPreferences`, from two sources: (1) `WidgetPush` from `ScryMessagingService` (`armed`,
  `heartbeatAt`, `lastEvent`); (2) on `updatePeriodMillis` (30 minutes) and when the widget is added,
  `GET /v1/guards` with the native `Session` (as in `IncidentAck`): the number of guards in status
  `ARMED` and `heartbeatAt`. On an error or 401 the last data is shown with its time. "Monitoring on"
  when the heartbeat was at most 60 s old when received, otherwise a warning. A tap opens the app
  (shields). The widget carries the CoinGecko attribution ("Powered by CoinGecko API").
- **Tile**: `ScryTileService` (`BIND_QUICK_SETTINGS_TILE`). A tap opens `ClipboardProbeActivity`
  (`startActivityAndCollapse(PendingIntent)` on API 34+); a long press uses the system
  `QS_TILE_PREFERENCES` on `MainActivity`. The app offers to add the tile with
  `StatusBarManager.requestAddTileService` (API 33+) from the `tile` permission card (`tile` is a
  `PermissionKind`; the request resolves from the `requestAddTileService` callback). Icon and label
  follow the Tile mockup.
- **`ClipboardProbeActivity`**: transparent, `noHistory`, `excludeFromRecents`. It reads the clipboard
  only in `onWindowFocusChanged(true)`, extracts entities (`EntityGrammar`), opens `OverlayActivity`
  with the text and calls `finish()`. The clipboard is never logged and never sent to the server whole.
  An empty clipboard shows a short toast and finishes.
- **Server**: may send `WidgetPush` at most once per 15 minutes, except for level 3 incidents.

## Consequences

- `contract.test.ts` checks the Kotlin copy of `WidgetPush` keys in `WidgetLogic` (INV-11).
- `react-native-android-widget` is not used; no new dependencies.
- Contracts do not change (`WidgetPush` and `routes.guards` already exist).
- The server does not send `widget` pushes yet: the widget works from the periodic refresh alone, and
  the latest-event line appears only with a push. See [native.md](../../modules/native.md#widget).
