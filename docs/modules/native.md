# Модуль native (`scry-native`)

- Владелец: naezo (см. OWNERS)
- Пути: `apps/mobile/modules/scry-native/`
- Контракты: JS API `apps/mobile/modules/scry-native/index.ts` (SPEC §4.2); payload FCM — `@scry/shared`
- Связанные ADR: ADR-0003 (компоненты в Android-библиотеке модуля, manifest merger)

## Назначение

Поток A. Все системные интеграции Android в одном Expo Module (Kotlin): `OverlayActivity` (вторая
RN-точка входа `ScryOverlay`), точки входа (PROCESS_TEXT, SEND/SEND_MULTIPLE, `scry://`), OCR ML Kit,
`ScryMessagingService` (FCM) и Red Phone (`IncomingAlarmActivity`, канал `scry_red_phone`, TTS),
права, пузырь (`BubbleService`), ассистент (`ScryVoiceInteractionService`), плитка и
`ClipboardProbeActivity`. SPEC: §4.1 (178–196), §4.2 (198–231), §4.3 (233–266), §4.10 (345–360).

## Публичный API

`ScryNative` (§4.2): `getLaunchPayload`, `addLaunchListener`, `finishOverlay`, `recognizeText`,
`permissions.status/request`, `bubble.show/update/hide`, `alarm.test`, `push.getToken/addTokenListener`,
`setSession`. Типы `LaunchPayload`, `LaunchSource`, `PermissionKind` — в `index.ts` модуля.

## Зависит от

Шаблон `expo-kit-wallet` (`MainApplication`, общий `ReactHost`); Gradle: ML Kit text-recognition,
firebase-messaging, androidx security-crypto (ADR-0003). Сервер — только нативный HTTP к
`POST /v1/resolve/quick`, `POST /v1/incidents/{id}/ack` (контракт `@scry/shared`).

## Заметки для воркера

- Сборка: `pnpm --filter @scry/mobile exec expo prebuild -p android` и `./gradlew assembleDebug`
  в `apps/mobile/android` (локально — `~/Android/Sdk`, JDK 21). В CI — джоб `android`.
- Скриншоты, буфер и текст не покидают устройство и не логируются (§11.3).
- Порядок вех: M0 скелет; M1 overlay + PROCESS_TEXT/share + OCR + Red Phone; M2 ассистент, пузырь.
