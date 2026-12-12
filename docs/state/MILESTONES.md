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
- Как запустить демо: —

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
- Как запустить демо: —

## M3: Сабмит — status: planned

- Эпик: scry-ub6
- Срок: **15 Dec 12:00 UTC** (сдача формы — не позже 15 Dec 18:00 UTC, запас ~6 ч)
- Цель: README (запуск, `.env.example`, «How CoinGecko API is used», «How Solana Mobile is used»,
  скриншоты), подписанный release APK в GitHub Release, RU-локализация, полировка; люди — видео ≤ 3 мин,
  форма, пост в X, публичность репо, пакет dApp Store.
- Сценарии: AC-30 … AC-32.
- Критерии демо: судья по README ставит APK и проходит connect + sign.
- Как запустить демо: —

## Вне дедлайна

Виджет, плитка QS, `ClipboardProbeActivity`; SKR-стейкинг и тревога по стейку; калибровка детектора
(`CALIBRATION.md`); Rug-Bounty; Blinks/Solana Pay; трежери компаний; Core-Telecom звонки; Sentry
(если нет DSN); публикация в dApp Store (ревью 3–4 рабочих дня); mainnet `scry_guard` без лимитов и аудит.
