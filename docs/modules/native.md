# native: `scry-native`

Owner: naezo (see `OWNERS`). Path: `apps/mobile/modules/scry-native/`. An Expo Module in Kotlin that holds every Android system integration; the JS API is `index.ts` and `src/types.ts`.

Related ADRs: 0003, 0004, 0005, 0007, 0009, 0010, 0013, 0020, 0022, 0023.

## Components

| Component | Role |
| --- | --- |
| `OverlayActivity` | Second React Native root (`ScryOverlay`) shown as a sheet over any app. A native skeleton covers the time until the first RN frame. Entry intents: `PROCESS_TEXT`, `SEND` text or image, `SEND_MULTIPLE` images, `scry://xray/*`. |
| `ScryMessagingService` | FCM receiver. Routes `alarm`, `notice` and `widget` payloads. Without `google-services.json` the build has no FCM and `push.getToken` rejects. |
| `IncomingAlarmActivity`, `AlarmController`, `AlarmActionReceiver` | Red Phone: full-screen call (channel `scry_red_phone`), TTS read-out, actions, missed-call notification. A repeated `alarm` for the same incident updates the screen in place: no second call, no repeated TTS. |
| `NoticeNotifier`, `NoticeActionActivity` | Push without a call (ADR-0022). `quiet` goes to channel `scry_quiet` (low importance); `headsup` goes to `scry_headsup` (high, no full-screen) with `Exit 100%` and `Open` buttons that open `scry://exit?incident=<id>&pct=100` or `scry://incident/<id>`. A later `alarm` dismisses the notice; no notice while the same incident rings or was answered. |
| `BubbleService` | Foreground service (`specialUse`, `floating_token_monitor`): floating bubble with 1 to 5 pinned tokens, status badge by `level`, halo when `incidentLevel >= 1`. Tap opens `ClipboardProbeActivity`; long tap opens a menu (unpin, open Shields, hide). Needs the overlay permission and API 26+. Badge statuses come only from `bubble.update` and FCM; there is no `WS /v1/live/pins` while the bubble is visible. |
| `ScryVoiceInteractionService`, `ScrySession`, `AssistScreen`, `AssistChips`, `ChipLayer` | Digital-assistant role. See "Assistant". |
| `ScryTileService`, `ClipboardProbeActivity`, `TilePreferencesAlias` | Quick Settings tile and clipboard check. See "Tile". |
| `ScryWidgetProvider`, `WidgetLogic` | Home-screen widget. See "Widget". |
| `Ocr` | ML Kit text recognition (bundled model), downscaled to 1600 px. Deletes its own `scry-share-*` copy after reading. |
| `ShareImage`, `ScryShareFileProvider` | System chooser for a PNG without waiting for a result. Accepts only `file://` `.png` inside the app's cache dirs, checked by canonical path. |
| `SessionStore` | Session for native HTTP (API base, install token, JWT, locale) in `EncryptedSharedPreferences`. |
| `LaunchStore`, `LaunchParser` | Turn an intent into a `LaunchPayload` for the sheet. |

`app.plugin.js` is the config plugin: it puts the `scry://` hosts `incident`, `drill`, `receipt`, `sign`, `exit`, `design`, `sandbox` on `MainActivity` and wires `google-services.json` when the file exists.

## JS API (`ScryNative`)

`getLaunchPayload`, `addLaunchListener`, `finishOverlay`, `addOverlayBackListener` (without a subscriber the sheet closes itself), `recognizeText`, `shareImage(fileUri, {title, text})`, `permissions.status/request`, `bubble.show/update/hide/addListener` (events `unpin` and `hidden`), `alarm.test`, `push.getToken/addTokenListener`, `setSession`.

## Assistant

`ScrySession.onHandleAssist` walks the view tree (`AssistScreen`: password and hidden nodes are skipped), keeps the result in memory only (`LaunchStore.pendingAssist`) and starts `OverlayActivity` with `source=assist`. One entity opens X-Ray directly. Several entities show the native `ChipLayer` card ("SCRY assistant", up to 20 chips, deduplicated). Each chip's verdict badge comes from a native `POST /v1/resolve/quick` (header `x-install-token`, 1 s timeout; on failure the chip shows "no verdict"). If the structure is empty, the session waits up to 1 s for a screenshot (2.5 s cap) and runs OCR in memory. An empty screen or `FLAG_SECURE` shows the sheet's empty state.

## Tile

Tap on `ScryTileService` starts `ClipboardProbeActivity`. Long tap goes to `TilePreferencesAlias`, which targets `MainActivity`. The probe is transparent, `noHistory` and out of recents. It reads the clipboard only in `onWindowFocusChanged(true)` and never stores or logs it. `ClipboardLogic.decide`: an entity opens the sheet (`source` `tile` or `clipboard`); otherwise a pinned token opens its X-Ray; otherwise a toast. The `tile` permission asks `StatusBarManager.requestAddTileService` on API 33+ (manual below that). `status` tracks `onTileAdded`/`onTileRemoved` and the request result, so a tile added before the first launch is not reported as `granted`.

## Widget

`ScryWidgetProvider` is a 4x3 home-screen widget built from `RemoteViews`, with no JS (ADR-0023). It shows the number of ARMED guards, the monitoring link and the latest critical event. Tap opens the app.

- Data: a `widget` FCM push (`WidgetPush`: `armed`, `heartbeatAt`, `lastEvent?`; parsed by `WidgetLogic.fromPush`) and, on `updatePeriodMillis` (30 min) and when the widget is added, `GET /v1/guards` for both clusters with the stored session (`WidgetLogic.combine`: sum of ARMED, oldest heartbeat among clusters that have guards). The refresh runs only when a JWT is stored; a failed or 401 refresh keeps the last data. Data lives in `SharedPreferences` `scry_widget`.
- State (`WidgetLogic.monitoring`): "Monitoring on" if the heartbeat was at most 60 s old when received; "Heartbeat HH:mm" if older; "No heartbeat" if null; "Updated HH:mm" if the data is older than 90 min; "No data yet" with no data.
- The server does not send `widget` pushes yet. The widget works from the periodic refresh alone; the last event line appears only with a push.

## Native contract copies (INV-11)

Kotlin cannot import `@scry/shared`, so `contract.test.ts` reads the sources as text and fails when a copy drifts or a new copy has no case. Covered: `IncidentAck` (headers, actions, path), `AlarmPayload`, `NoticeLogic` (keys, values, channels), `WidgetLogic` (`type`, keys, guards path, clusters), `AssistChips` (path, entity limit, levels), `levelTone`, `BubbleLogic` pin keys, permissions, event names and payloads, `setSession` keys, launch sources, and `"ScryOverlay"` against `overlay-entry.tsx`. A meta case requires every `.kt` that sends events or parses payloads to be covered or listed with a reason. `EntityGrammar.kt` is checked through `packages/shared/test-vectors/entities.json`. Change both sides in one branch.

## Constraints

- Screenshots, clipboard and screen text never leave the device and are not logged; only entities go to `resolve/quick`. Native code calls the server only at `POST /v1/incidents/{id}/ack` (install token; works without a JWT), `POST /v1/resolve/quick` and `GET /v1/guards`. The bundled ML Kit sends Google anonymous API usage statistics (no images or text). Red Phone loads token logos only from CoinGecko hosts.
- Visible strings live in `res/values/strings.xml` and `values-ru/strings.xml` (no automated parity check). Red Phone TTS text arrives in the push; the voice uses `Locale.getDefault()`. `Session.locale` is stored but not read natively.
- New Gradle dependencies need an ADR (0004, 0005); the host's React Native is `compileOnly`.

## Build and tests

- Build: `pnpm --filter @scry/mobile exec expo prebuild -p android`, then `./gradlew assembleDebug` in `apps/mobile/android` (JDK 21). CI job `android` also runs `:scry-native:testDebugUnitTest`; release APKs come from `.github/workflows/release.yml`.
- JUnit tests in `android/src/test/java/dev/nightloom/scrynative/` cover the pure logic (Red Phone, notice, widget, bubble, clipboard, assistant, launch parsing, OCR, share paths, entity grammar, permissions, ack).
- Debug builds include `DebugAlarmReceiver`: `adb shell am broadcast -n <pkg>/dev.nightloom.scrynative.DebugAlarmReceiver` with `AlarmPayload` fields as extras rings Red Phone without FCM.
- `contract.test.ts` runs in the root vitest run.
