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
- Как запустить демо: —
- Новые допущения: —
- Отчёт арх-аудита: —

## M1: Демо-ядро (Must) — status: planned

- Эпик: scry-0ow
- Срок: **14 Dec 06:00 UTC**
- Цель: сценарий PRODUCT §6 (эпизоды AC-D1…AC-D3) целиком на devnet: выделение/share → шторка X-Ray
  (клоны, Shiller X-Ray, RWA) → `Buy + Arm` одной подписью → учебная тревога → звонок поверх блокировки
  с TTS и ссылкой на Explorer; песочница и режим судьи; атрибуция везде.
- Сценарии: AC-1 … AC-21.
- Критерии демо: сценарий §8.2 от установки APK до Explorer ≤ 3 мин на эмуляторе API 35 + Fake Wallet.
- Как запустить демо: —

## M2: Should и урезанное Must — status: planned

- Эпик: scry-9t0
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
