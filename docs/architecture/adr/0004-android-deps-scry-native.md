# ADR-0004: Android-зависимости (Gradle) модуля scry-native

- Статус: accepted
- Дата: 2026-12-11
- Машина/автор: naezo (лид)
- Задача: scry-2ez.5 (спайк S8), подготовка scry-0ow.4 (OCR), scry-0ow.6 (FCM)

## Контекст

`deps.allow` и `verify:deps-allowlist` покрывают манифесты npm и Cargo, но не Gradle. Нативный модуль
`apps/mobile/modules/scry-native` (ADR-0003: компоненты в Android-библиотеке модуля, манифест через
merger) тянет Android-библиотеки напрямую в своём `android/build.gradle`. Спайк S8 показал, что
`OverlayActivity : ReactActivity` требует AppCompat-тему → прямая зависимость `androidx.appcompat`.
SPEC §3.3 уже называет для модуля ML Kit Text Recognition v2 (bundled) и Firebase Cloud Messaging
с собственным `FirebaseMessagingService`.

## Варианты

1. Разрешить список Gradle-зависимостей модуля этим ADR; новая — только через ADR.
2. Расширить `verify:deps-allowlist` на `build.gradle` — правка `scripts/verify` (только человек),
   для 5 зависимостей не окупается в срок хакатона.

## Решение

Вариант 1. Разрешённые Gradle-зависимости `scry-native` (версии — актуальные стабильные на момент
задачи, совместимые с RN 0.88 / AGP шаблона):

- `androidx.appcompat:appcompat` — тема `ReactActivity` для `OverlayActivity` (уже транзитивно через
  `react-android`; прямая — для явности).
- `com.google.mlkit:text-recognition` — OCR §4.4, bundled-модель (работает без GMS на эмуляторе).
- `com.google.firebase:firebase-messaging` (+ плагин `com.google.gms.google-services` через
  config-plugin/prebuild) — FCM §4.10, тревога обрабатывается нативно без JS.
- `androidx.security:security-crypto` — `EncryptedSharedPreferences` для `setSession` (§4.2, §4.10 п.7:
  нативный ack инцидента без JS).

- `com.facebook.react:react-android` — только `compileOnly` (API ReactActivity/ReactHost; в рантайме
  приходит из приложения, ADR-0003). Дописано по арх-аудиту M0, 2026-12-11.

Любая другая Gradle-зависимость модуля — новый ADR.

## Последствия

- Инварианты: без машинной проверки (Gradle вне `deps-allowlist`); ревьюер сверяет `build.gradle`
  модуля с этим списком.
- Зависимости (добавить в deps.allow): — (npm/Cargo не меняются).
- Затронутые модули и контракты: native. `google-services.json` не коммитится (ждёт человека, Firebase).
