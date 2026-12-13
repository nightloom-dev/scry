# Модуль native (`scry-native`)

- Владелец: naezo (см. OWNERS)
- Пути: `apps/mobile/modules/scry-native/`
- Контракты: JS API `apps/mobile/modules/scry-native/index.ts` (SPEC §4.2); payload FCM — `@scry/shared`
- Связанные ADR: ADR-0003 (компоненты в Android-библиотеке модуля, manifest merger), ADR-0004 (Gradle),
  ADR-0005 (JUnit), ADR-0009 (`onOverlayBack`), ADR-0010 (INV-11: Kotlin-копии контракта), ADR-0013 (`onBubble`,
  `Pin.symbol`); proposed — ADR-0007 (ack по installToken)

## Назначение

Поток A. Все системные интеграции Android в одном Expo Module (Kotlin): `OverlayActivity` (вторая
RN-точка входа `ScryOverlay`, нативный скелет `scry_overlay_skeleton.xml` до первого кадра RN), точки входа
(PROCESS_TEXT, SEND text/image, SEND_MULTIPLE image, VIEW `scry://xray/*` → шторка; `scry://{incident,drill,receipt,
sign,exit}` → `MainActivity` — config plugin `app.plugin.js`, A-49; он же подключает `google-services.json`), OCR ML Kit,
`ScryMessagingService` (FCM), Red Phone (`IncomingAlarmActivity`, канал `scry_red_phone`, TTS) и пуш без звонка `notice` (`NoticeNotifier`, ADR-0022),
права, пузырь (`BubbleService`), ассистент (`ScryVoiceInteractionService`); плитка `ScryTileService` и `ClipboardProbeActivity` (ADR-0023, scry-edi.19).
SPEC: §4.1 (178–196), §4.2 (198–231), §4.3 (233–266), §4.10 (345–360).

## Публичный API

`ScryNative` (§4.2): `getLaunchPayload`, `addLaunchListener`, `finishOverlay`, `addOverlayBackListener` (ADR-0009: «назад» шторки, без подписчика Activity закрывается сама), `recognizeText`, `shareImage` (чузер PNG из кэша без ожидания результата: expo-sharing в песочнице зависал на onActivityResult, scry-9t0.39, ADR-0020; `opts.title/text`; путь — file:// только `.png` внутри cacheDir/externalCacheDir по canonicalFile, uri через `ScryShareFileProvider` с cache-path и external-cache-path),
`permissions.status/request`, `bubble.show/update/hide/addListener` (ADR-0013), `alarm.test`, `push.getToken/addTokenListener`,
`setSession`. Плоский нативный модуль `ScryNative` (`src/native.ts`) собирается во вложенный API в `index.ts`;
типы `LaunchPayload`, `LaunchSource`, `PermissionKind`, `PermissionStatus`, `EntityRef`, `Pin`, `BubbleEvent`, `AlarmPayload`,
`SessionInput` и списки `LAUNCH_SOURCES`, `PERMISSION_KINDS`, `PERMISSION_STATUSES` (для INV-11) — `src/types.ts` (A-33).

Состояние после M1-задач в main: работают `getLaunchPayload`/`addLaunchListener`/`finishOverlay` (PROCESS_TEXT,
SEND text), `permissions`, `setSession`, `alarm.test`, `recognizeText` (ML Kit, даунскейл 1600 px, удаление своей копии `scry-share-*`; ML Kit bundled отправляет Google анонимную статистику использования API — без изображений и текста); `push` (FCM; без google-services.json getToken отклоняется ошибкой); `bubble` — `BubbleService` (scry-9t0.10). Манифест: `OverlayActivity`, `IncomingAlarmActivity`, `AlarmActionReceiver`; в debug — `DebugAlarmReceiver`.
Ассистент (scry-9t0.8): `ScrySession.onHandleAssist` → `AssistScreen` (чистый обход дерева; пароли и скрытое пропускаются) → `LaunchStore.pendingAssist` (только память) → `OverlayActivity` с action `ACTION_ASSIST`; payload `source=assist`, `screen.texts`, `entity` при ровно одной сущности; пустой экран/FLAG_SECURE → пустое состояние шторки.
Чипы (scry-9t0.9): сущности ищутся по узлам, одинаковые схлопываются (первая остаётся); одна → сразу X-Ray, несколько → нативный слой `ChipLayer` (`onCreateContentView`): карточка снизу «SCRY assistant · N on this screen» с рядом чипов-сущностей (до 20; макет AssistChips, дизайн v2). Значок вердикта чипа (форма и цвет, `levelTone`) — из нативного `POST /v1/resolve/quick` (`AssistChips.fetchLevels`, заголовок `x-install-token`, таймаут 1 с; ошибка/таймаут → кольцо «нет вердикта»; на сервер уходят только сущности). Структура пуста → ждём скриншот 1 с от структуры (потолок 2,5 с от onShow) и OCR `Ocr.recognizeBitmap` в памяти, без файла на диске. Тап по чипу → `OverlayActivity` с `entity` этого чипа.

### Пузырь (`BubbleService`, §4.3.4)

`bubble.show(pins)` (нужно право overlay, иначе промис отклоняется), `update(pins)` (пока пузырь скрыт — no-op),
`hide()`, `addListener(cb)` — Expo-событие `onBubble` (ADR-0013): `{type:'unpin', mint}` | `{type:'hidden'}`. Ниже API 26 `show` отклоняется. 1–5 токенов (`BubbleLogic.normalize`),
`Pin.symbol?` — подпись кружка (иначе 4 символа mint). Значок статуса в углу кружка — по `level` (круг/треугольник/квадрат/кольцо, цвет `@color/scry_*`), пульсация при `incidentLevel ≥ 1` (не при выключенных аниматорах).
Тап → `ClipboardProbeActivity` (§4.3.4): в буфере есть сущность → шторка с текстом (`source: clipboard`), иначе `OverlayActivity` по `scry://xray/token/{mint}` (`source: bubble`, extra `scry_origin`); долгий тап → меню: открепить, открыть щиты, скрыть.
Foreground `specialUse`, subtype `floating_token_monitor`. ponytail: статусы из `update` + FCM; WS `/v1/live/pins`
при видимом пузыре — позже.

### Плитка и буфер (ADR-0023, §4.3.4)

`ScryTileService` (`BIND_QUICK_SETTINGS_TILE`, иконка `scry_ic_notification`, подпись «X-Ray screen» / подзаголовок по макету Tile):
нажатие → `ClipboardProbeActivity` (API 34+ `startActivityAndCollapse(PendingIntent)`, ниже — Intent; на заблокированном устройстве `unlockAndRun`),
долгое → `activity-alias` `TilePreferencesAlias` (QS_TILE_PREFERENCES) на `MainActivity`. `ClipboardProbeActivity` — прозрачная,
`noHistory`, `excludeFromRecents`; буфер читается только в `onWindowFocusChanged(true)`, не хранится и не логируется; выбор действия —
чистая `ClipboardLogic.decide` (сущность → шторка `source: tile|clipboard` через PROCESS_TEXT; нет, но есть токен пузыря → X-Ray токена; иначе тост).
Право `tile` (`PermissionKind`): `request` — `StatusBarManager.requestAddTileService` (API 33+, ниже — вручную); `status` — запоминаем
`onTileAdded`/`onTileRemoved` и ответ запроса (системного геттера нет). Ограничение: плитка, добавленная до первого запуска, не видна как `granted`.

## Зависит от

Шаблон `expo-kit-wallet` (`MainApplication`, общий `ReactHost`). Gradle — только по ADR-0004/0005: сейчас
`androidx.appcompat`, `androidx.security:security-crypto`, `com.google.mlkit:text-recognition` 16.0.1, `firebase-messaging`, `junit` (test); `compileOnly react-android` — RN хоста
для `OverlayActivity : ReactActivity` (ADR-0003), в APK не добавляет нового. Сервер — только нативный HTTP к
`POST /v1/incidents/{id}/ack` и (M2, scry-9t0.9) `POST /v1/resolve/quick` (контракт `@scry/shared`).

## Заметки для воркера

- Сборка: `pnpm --filter @scry/mobile exec expo prebuild -p android` и `./gradlew assembleDebug`
  в `apps/mobile/android` (локально — `~/Android/Sdk`, JDK 21). В CI — джоб `android` (Actions сейчас без минут,
  scry-wisp-4mh); release APK — `.github/workflows/release.yml` (корень). Без `google-services.json` prebuild
  собирает APK без FCM: Red Phone только по `alarm.test` (release — scry-ub6.4).
- Скриншоты, буфер и текст не покидают устройство и не логируются (§11.3).
- Пуш `notice` (ADR-0022): `quiet` → канал `scry_quiet` (LOW, только шторка), `headsup` → `scry_headsup` (HIGH, без full-screen) с кнопками `Exit 100%` (`exit=1`) и `Open`; тап → `scry://incident/<id>`; текст `detail · Data: CoinGecko`.
  Кнопки `Exit 100%` и `Open` идут через `NoticeActionActivity` (прозрачная): снимают notice и открывают `noticeLink` — `exitDeepLink(id, 100)` (`scry://exit?incident=<id>&pct=100`) или `scry://incident/<id>`. `alarm` снимает notice инцидента; notice, пришедший пока тот же инцидент звонит или звонок отвечен (`AlarmController.callState`), не показывается (`shouldShowNotice`, решение лида к ADR-0022). Повторный `alarm` по звонящему/отвеченному инциденту: второго звонка нет, уведомление обновляется (`setOnlyAlertOnce`, таймер пропущенного не сбрасывается), открытый `IncomingAlarmActivity` обновляется на месте (в т.ч. тон `redPhoneTone` при росте level 2→3), TTS не перечитывается.
- Видимые строки — только `res/values/strings.xml` + `values-ru/strings.xml` (одинаковый набор `<string>`; машинной
  проверки паритета нет). Текст TTS Red Phone приходит в FCM (`tts`, язык — `prefs.locale` из `POST /v1/devices`),
  голос — `Locale.getDefault()`; `Session.locale` хранится, но нативом пока не читается.
- Kotlin дублирует контракт (без JS в рантайме). INV-11 (`contract.test.ts`), список копий = список кейсов:
  `IncidentAck.kt` (заголовки, действия ack ← `auth.ts`, `incidents.ts`; путь ← `routes.incidentAck`), `AlarmPayload.kt`
  (поля, `fromMap`, `PUSH_KEYS` ← `AlarmPush`; `"alarm"`, `"auto_executed"`), `AssistChips.kt` (путь resolve/quick, лимит 20, `Level` ← `routes.ts`, `xray.ts`), `ScryUi.kt` (`levelTone`: строки `Level`), `BubbleLogic.kt` (ключи `Pin`),
  `NoticeLogic.kt` (`type`, ключи, значения `level/style/exit/drill` ← `NoticePush`; каналы по `style`), `Permissions.kt` (`KINDS` ← `PERMISSION_KINDS`, статусы ← `PERMISSION_STATUSES`), `Events(...)`, `sendEvent`/`OnStartObserving` и payload событий (`onPushToken`, `onBubble` ← `BubbleEvent`, `BubbleService.kt`) ↔ `addListener` в
  `index.ts`/`native.ts`, ключи `setSession` (`ScryNativeModule.kt`, `Session.kt`) ← `SessionInput`, `LaunchParser.kt`
  (source ⊂ `LAUNCH_SOURCES`, ключи ⊂ `LaunchPayload`, entity ⊂ `EntityInput`), `"ScryOverlay"` ↔ `overlay-entry.tsx`.
  Мета-кейс: каждый `.kt` с `sendEvent(`/`Events(`/`fromMap`/`getString("…")` читается через `kt('<Имя>')` либо в списке
  исключений теста с причиной. `EntityGrammar.kt` (← `packages/shared/src/entities.ts`) — паритет через
  `test-vectors/entities.json`.
  Меняешь одну сторону — меняй другую в той же ветке; новая копия — сразу кейс в `contract.test.ts`.
- Порядок вех: M0 скелет; M1 overlay + PROCESS_TEXT/share + OCR + Red Phone; M2 ассистент, пузырь; M3 RU (`values-ru`),
  release APK. Чипы ассистента (`resolve/quick`, scry-9t0.9) — в работе.
