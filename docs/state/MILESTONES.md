# Вехи

Веха = вертикальный срез, который можно запустить и посмотреть. Текущая — с `status: active`.
Статусы: planned · active · demo (ждёт гейтов) · done.
План от дедлайна назад: сабмит 15 Dec 23:59:59 UTC, всё сдаваемое готово к **15 Dec 12:00 UTC**.
Режим хакатона (PHASE0.md): гейты заводятся, но следующая веха от них не зависит.

## M0: Фундамент — status: active

- Срок: **12 Dec 08:00 UTC**
- Эпик: scry-2ez
- Гейты: scry-wfb (апрув naezo), scry-8tk (апрув artem), scry-1gn (общая демо)
- Цель: pnpm-монорепо по ADR-0003, шаблон `expo-kit-wallet` в `apps/mobile`, пустой `scry-native`,
  контракт `@scry/shared` (zod DTO §5.2, §5.5.5) + фикстуры, скелет сервера (Fastify, Postgres, Redis,
  миграции, клиент CoinGecko с кешем, SIWS, RPC-прокси), скелет `scry_guard`, CI (verify + android), спайки
  S1, S8 (naezo), S4, S5 (artem).
- Сценарии: AC-0.1 … AC-0.4.
- Критерии демо: `scripts/verify` и CI зелёные на main; APK из CI ставится на эмулятор, connect в Fake
  Wallet; сервер отдаёт данные CoinGecko; архитектура, контракт и допущения показаны.
- Как запустить демо (половина naezo; сервер AC-0.4 — artem):
  1. `pnpm install --frozen-lockfile && scripts/verify` → зелёный (AC-0.1, AC-0.3, AC-5).
  2. APK: Actions → verify → Run workflow (main) → артефакт `app-debug` → `adb install`; Fake Wallet
     `adb install fakewallet-v1-debug.apk`; `maestro test e2e/maestro/ac-0.2.yaml` (AC-0.2). Прогон
     2026-12-11T23:19Z на emulator-5554 (AVD scry35, release-APK из main + scry-0ow.3, EXPO_PUBLIC_API_MOCK=1):
     зелёный — Settings → connect → Fake Wallet «Sign in» (SIWS) → `wallet-account` виден.
- Арх-аудит M0 (naezo, 2026-12-11T23:31Z): пройден с задачами — depcruise и INV-1…10 зелёные, deps.allow =
  package.json, Gradle по ADR-0004/0005; документы обновлены (PR #33); задачи scry-0ow.23 (setSession из JS),
  .24 (POST /v1/devices), .25 (SYSTEM_ALERT_WINDOW вырезан в release), .26 (смена сети — один эффект),
  .27 (тест Kotlin-копий контракта). Сервер (artem) не аудирован: кода в main нет.
  3. Шторка (S8): Chrome/Настройки → выделить текст с адресом → ⋮ → «Scan with SCRY» → шторка поверх
     приложения; Назад → обратно. S1: connect/sign из шторки — `docs/spikes/S1.md`.
  4. Показать: `docs/architecture/ARCHITECTURE.md`, ADR-0001…0005, `packages/shared` (контракт),
     `docs/spec/ASSUMPTIONS.md`, спайки `docs/spikes/S1.md`, `S3.md`, `S8.md`.
- Новые допущения: A-1, A-2, A-10…A-13, A-17, A-26, A-27 (M0); риски спайков: S8 cold TTID 520–620 мс > 300 мс, S3 «звонок виден» до 9.7 с на нагруженном эмуляторе (≤5 с не подтверждено).
- Отчёт арх-аудита: пройден с задачами (naezo), см. пункт выше и PR #33; половина artem — после серверного кода.

## M1: Демо-ядро (Must) — status: active

- Эпик: scry-0ow
- Гейты: scry-6oa (апрув naezo), scry-880 (апрув artem), scry-86s (общая демо)
- Срок: **14 Dec 06:00 UTC**
- Цель: сценарий PRODUCT §6 (эпизоды AC-D1…AC-D3) целиком на devnet: выделение/share → шторка X-Ray
  (клоны, Shiller X-Ray, RWA) → `Buy + Arm` одной подписью → учебная тревога → звонок поверх блокировки
  с TTS и ссылкой на Explorer; песочница и режим судьи; атрибуция везде.
- Сценарии: AC-1 … AC-21.
- Критерии демо: сценарий §8.2 от установки APK до Explorer ≤ 3 мин на эмуляторе API 35 + Fake Wallet.
- Как запустить демо (половина naezo, мок-режим — сервер artem ещё на M0):
  1. `pnpm i`; APK: `cd apps/mobile && npx expo prebuild -p android` (если нет android/), затем
     `cd android && EXPO_PUBLIC_API_MOCK=1 ./gradlew assembleRelease -x lint -PreactNativeArchitectures=x86_64`
     (одна сборка за раз — ОЗУ 15 ГБ); `adb install -r app/build/outputs/apk/release/app-release.apk`.
  2. Эмулятор API 35, `adb install ~/Android/apks/fakewallet-v1-debug.apk` (MWA + SIWS).
  3. Онбординг → песочница: долгий тап по скриншоту → «Поделиться» → SCRY (OCR → X-Ray); выделение текста →
     «Scan with SCRY» (PROCESS_TEXT); режим судьи (devnet, учебная тревога); Connect → Fake Wallet → Sign in;
     X-Ray → `Buy + Arm` (бандл-мок) → кошелёк; Drill → звонок Red Phone поверх блокировки (alarm.test) →
     Explorer. Шторка «назад», голосовая почта (History).
  4. Maestro в CI: `gh workflow run e2e.yml` (эмулятор раннера, артефакт `maestro`); локально —
     `maestro test e2e/maestro/` (ac-0.2, 3, 9, 19, 21, 25, 26).
- e2e в CI на main (run 48985092985, release x86_64 мок): 7/7 — AC-0.2, AC-3 (scry-share-* удалён), AC-9,
  AC-19, AC-21, AC-25, AC-26; по пути починены share картинки в release (0ow.46) и первый тап при клавиатуре (0ow.47).
- Оговорки: реальный
  devnet-сценарий — после сервера artem (0ow.33…40); FCM — нужен google-services.json от людей (Firebase);
  логотип CoinGecko — scry-0ow.18 (Brand Kit за Cloudflare); OCR-приёмка 0ow.4 закрыта по AC-3 (≤800 мс — на Seeker).
- Новые допущения M1: A-50…A-55.

## M2: Should и урезанное Must — status: active

- Эпик: scry-9t0
- Гейты: scry-9g5 (апрув naezo), scry-5xj (апрув artem), scry-1he (общая демо)
- Задачи: naezo scry-9t0.7…19 (+ decision scry-vuw Seeker Connect), artem scry-9t0.1…6; mainnet-покупка
  на клиенте без изменений (useTrade cluster-агностичен), Post-Time Alignment сделан в M1
- Срок: **14 Dec 22:00 UTC**
- Цель: жест ассистента с чипами (S2) и Kotlin-грамматика, пузырь, SGT Crowd Radar, квитанции, чаевые
  SKR, карточка для шаринга, голосовая почта, Discover, живой поток, Post-Time Alignment, mainnet-покупка
  через Jupiter, Seeker Connect.
- Сценарии: AC-22 … AC-26, AC-D4.
- Критерии демо: эпизод AC-D4; ассистент над Chrome на эмуляторе.
- Как запустить демо (половина naezo, мок-режим — сервер artem ещё на M0):
  1. Сборка и Fake Wallet — как в M1 (`EXPO_PUBLIC_API_MOCK=1`, assembleRelease, эмулятор API 35).
  2. Ассистент (AC-22): Настройки Android → Цифровой помощник → SCRY; Chrome с текстом про токен → жест
     ассистента → чипы сущностей (Kotlin-грамматика, AC-23) → тап → X-Ray в шторке. Цвет чипов и OCR
     скриншота — после #85 (scry-9t0.9, ждёт CI); без него чипы серые.
  3. X-Ray → Pin → пузырь поверх приложений (ADR-0013); Radar-голос (AC-24, мок SGT); Share card → PNG
     (AC-26, `maestro test e2e/maestro/ac-26.yaml`); квитанция → якорение memo → History.
  4. Пропущенный звонок Drill 45 с → «Голосовая почта» в History (AC-25, `e2e/maestro/ac-25.yaml`).
  5. Деньги (A-60): Buy с Fake Wallet → итог; «статус неизвестен» держит Buy/Arm и даёт ссылку Explorer,
     ручная проверка подтверждения; RU-интерфейс при русской локали эмулятора («4 мин назад», ADR-0016).
  6. Чаевые SKR (AC-D4, ADR-0011): X-Ray токена с флагом → Crowd Radar → «Flag confirmed … ago» → Tip 10/50/100
     → Fake Wallet → итог; Настройки → баланс SKR + ссылка на стейк. Arm-порог «Auto» → «27% (auto)» (ADR-0008).
- Оговорки: живой поток, Discover, mainnet-покупка
  и квитанции на сервере — задачи artem 9t0.1…6; android-сборка и JUnit (AC-23) — в CI (репо публичный);
  e2e CI: AC-25 и AC-26 зелёные (run 48985092985; AC-26 починен в scry-9t0.39, ADR-0020 — нативный шаринг).
- Новые допущения M2: A-56…A-63.

## M3: Сабмит — status: active

- Эпик: scry-ub6
- Гейты: scry-9mh (апрув naezo), scry-0gt (апрув artem), scry-arb (общая демо)
- Задачи: naezo ub6.1 README + .env.example, ub6.2 RU-локализация (после мержа M2); artem ub6.3 README
  сервер + infra/.env.example + деплой; лид — release workflow (AC-31, ключ подписи — люди).
- Срок: **15 Dec 12:00 UTC** (сдача формы — не позже 15 Dec 18:00 UTC, запас ~6 ч)
- Цель: README (запуск, `.env.example`, «How CoinGecko API is used», «How Solana Mobile is used»,
  скриншоты), подписанный release APK в GitHub Release, RU-локализация, полировка; люди — видео ≤ 3 мин,
  форма, пост в X, публичность репо, пакет dApp Store.
- Сценарии: AC-30 … AC-32.
- Критерии демо: судья по README ставит APK и проходит connect + sign.
- Как запустить демо (половина naezo): README «Quick start for judges» — APK из GitHub Release (после секретов
  подписи, scry-wisp-ivx) или локальная сборка (`pnpm android:build`, мок-режим `EXPO_PUBLIC_API_MOCK=1`);
  Fake Wallet → Connect → Sign in → X-Ray → Buy (подпись) → итог; RU при русской локали устройства.
- Оговорки: релиз — секреты подписи и GOOGLE_SERVICES_JSON_BASE64 от людей (scry-wisp-ivx); скриншоты README
  сняты в CI (#153, readme-shots.yaml, мок; заменить снимками с Seeker — по желанию людей); «Run the server» — artem (ub6.3); видео, форма, пост — люди. Арх-аудит M3 (#109): к демо — да.
- Новые допущения M3: нет (A-63 уточнён в M2-хвостах).

## Вне дедлайна

Виджет, плитка QS, `ClipboardProbeActivity`; SKR-стейкинг и тревога по стейку; калибровка детектора
(`CALIBRATION.md`); Rug-Bounty; Blinks/Solana Pay; трежери компаний; Core-Telecom звонки; Sentry
(если нет DSN); публикация в dApp Store (ревью 3–4 рабочих дня); mainnet `scry_guard` без лимитов и аудит.
