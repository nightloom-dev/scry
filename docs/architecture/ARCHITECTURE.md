# Архитектура scry

> Текущее состояние (половина naezo — после аудита M3; половина artem — после M2). Расхождение с кодом разбирает `arch-auditor`; изменение — через ADR.
> Источник: SPEC §3 (80–172), §4.1–4.5, §5.1–5.2, §13.3; решения — ADR-0003.

## Стек

pnpm-монорепо (`node-linker=hoisted`), TypeScript strict, Node 24 для тулинга. Мобильное — шаблон
`expo-kit-wallet` (Expo ~58, RN 0.88, `@solana/kit`, `@wallet-ui/react-native-kit`; на Seeker — `@solana-mobile/seeker-connect-react-native`, ADR-0012; react-query) + Expo
Module `scry-native` (Kotlin). Сервер — Fastify 5, zod, Drizzle, Postgres 16, Redis 7, CoinGecko SDK,
Helius RPC, Jupiter v2, FCM. On-chain — Anchor + LiteSVM. Тесты — Vitest, anchor test, JUnit, Maestro.
Детали и список зависимостей — ADR-0003, `deps.allow`. Языки UI — EN и RU (§11.5): JS — `t()` из `lib/i18n`
(язык по локали устройства через `Intl`, без новой зависимости), натив — `res/values` + `values-ru`.
Релиз — `.github/workflows/release.yml` (AC-31): тег `v*` → подписанные `scry-universal` (arm64-v8a + x86_64) и
`scry-arm64-v8a` APK в GitHub Release; ключ — секреты репо (люди, scry-wisp-ivx); без переменной `SCRY_API_URL` —
мок-сборка `*-mock.apk`. GitHub Actions сейчас без минут (scry-wisp-4mh): гейт Done — локальный `scripts/verify`.

## Компоненты и границы

```
Android / Seeker                                   SCRY backend (VPS, docker compose)
┌─────────────────────────────────────────┐        ┌──────────────────────────────────┐
│ Точки входа ОС: PROCESS_TEXT · Share ·   │        │ api (Fastify): HTTP/WS v1, SIWS,  │
│ Assist · Bubble · Tile · deep links      │        │ X-Ray, resolver, trade/guards     │
│        │ scry-native (Kotlin)            │ HTTPS  │ prepare, RPC-прокси, CG-прокси    │──► CoinGecko REST+WS
│        ▼                                 │ ─────► │                                   │──► Helius RPC (main+dev)
│ OverlayActivity ─ RN root ScryOverlay    │  zod   │ worker: stream-hub · detector ·   │──► Jupiter v2
│ MainActivity    ─ RN root expo-router    │  DTO   │ keeper · notifier · drill · jobs  │──► FCM
│   (общий ReactHost, react-query, wallet) │ ◄───── │ Postgres 16 · Redis 7             │
│ IncomingAlarmActivity (натив, без JS) ◄──┼── FCM ─┤                                   │──► scry_guard (devnet/mainnet)
│ Кошелёк: MWA / Seeker Connect ───────────┼────────────────────────────────────────────► Solana (signAndSendTransactions)
└─────────────────────────────────────────┘        └──────────────────────────────────┘
```

Правила границ:
- Мобильное и сервер общаются **только** по HTTP/WS API v1, типы и валидация — `@scry/shared`
  (`depcruise:no-cross-app`). Ключи CoinGecko/Helius/Jupiter — только на сервере (прокси).
- Мобильное не собирает транзакции программы: сервер отдаёт неподписанные v0-транзакции
  (`/prepare`-эндпоинты), приложение подписывает `signAndSendTransactions` и подтверждает `POST /v1/tx/confirm`.
- Кошелёк в `mobile` — только через `features/wallet/data-access/use-wallet.ts` (MWA или Seeker Connect, ADR-0012);
  подпись бандла — `use-sign-bundle` (батчи, «статус неизвестен» A-60/A-63); на пути MWA `signAndSendTransactions`
  собран через `connectAnd` + `keepSignatures` (подписи переживают сбой закрытия сессии, A-63). Замок подписи —
  `use-sign-lock` (A-60): запись в общем QueryClient по (кластер, id: mint | `guard:<id>` | `exit:<incident>`), TTL 90 с
  (срок blockhash), переживает закрытие шторки; снимают его только отмена, отказ и -5. `use-sign-bundle` о замке не знает.
  Ошибки кошелька классифицирует только `wallet/util/wallet-error` (depcruise `wallet-errors-only-in-wallet`, ADR-0014),
  итог подписи показывает `SignErrorText`. `@wallet-ui/react-native-kit` импортируют только
  `wallet`, `cluster` (кластеры) и `core` (провайдер), Seeker Connect — только `wallet` (depcruise `wallet-sdk-only-in-wallet`).
- `@scry/shared` — лист: не зависит ни от одного приложения (`depcruise:shared-is-leaf`).
- IDL `scry_guard` — внутренний контракт `server` ↔ `guard` (обе — artem); в `@scry/shared` только
  Program ID и статусы Guard.

## Модули

| Модуль | Путь | Назначение | Владелец | Док |
| --- | --- | --- | --- | --- |
| `native` | `apps/mobile/modules/scry-native/` | Поток A. Expo Module (Kotlin): `OverlayActivity`, точки входа, OCR ML Kit, FCM, Red Phone, пузырь, ассистент, права | naezo | `docs/modules/native.md` |
| `mobile` | `apps/mobile/` (кроме `modules/`) | Поток B. RN UI: expo-router экраны, шторка `ScryOverlay`, X-Ray (Radar, живой поток, share card), кошелёк (MWA; на Seeker — Seeker Connect, ADR-0012) и SIWS, сделки, Guard UI, Discover, History (квитанции, голосовая почта), выход из инцидента, закрепления пузыря, песочница, тревога | naezo | `docs/modules/mobile.md` |
| `shared` | `packages/shared/` | Контракт: zod DTO API v1, константы, грамматика сущностей, тест-векторы, фикстуры | naezo | `docs/modules/shared.md` |
| `server` | `apps/server/` | Поток C. api + worker: CoinGecko, resolver, X-Ray, сделки, guards, детектор, keeper, FCM, drill, SGT/радар | artem | `docs/modules/server.md` |
| `guard` | `programs/scry-guard/` | Поток D. Anchor-программа Escape Hatch, LiteSVM-тесты, деплой | artem | `docs/modules/guard.md` |
| `drill` | `tools/drill-capture/`, `drill-packs/` | Запись drill packs с CoinGecko, replay детектора | artem | `docs/modules/drill.md` |
| `infra` | `infra/` | docker compose, Caddy, `.env.example`, деплой VPS | artem | `docs/modules/infra.md` |
| корень | `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `eslint.config.js`, `.dependency-cruiser.cjs`, `vitest.config.ts`, `.github/`, `.longhaul/verify.toml`; `e2e/` — общий путь (OWNERS), ведёт лид | Монорепо, verify, CI, релиз APK, приёмка | naezo (лид) | ADR-0003 |

## Контракт между половинами

- `packages/shared/src/api/` — zod-схемы запросов/ответов всех эндпоинтов §5.2, `Verdict`/`Fact` §5.5.5,
  ошибка `{ error: { code, message } }`, сообщения WS, payload FCM (`type=alarm|widget`).
- `packages/shared/fixtures/` — эталонные ответы для мок-клиента мобильного (ASSUMPTIONS A-17);
  валидируются схемами в тестах.
- `packages/shared/src/entities.ts` + `test-vectors/entities.json` — грамматика §4.4 (TS; Kotlin `EntityGrammar.kt` — паритет по тем же векторам).
- Изменение — ADR + сообщение соседу + задачи владельцам (ASSUMPTIONS A-11).

## Потоки данных

1. **X-Ray.** Вход ОС → `OverlayActivity` (нативный скелет до первого кадра RN) → `scry-native` кладёт
   `LaunchPayload` → `ScryOverlay` извлекает сущности (`@scry/shared`; картинка — `recognizeText`) →
   `POST /v1/resolve` → параллельно `GET /v1/xray/token/{mint}` (быстрый) и `/deep` → рендер вердикта с
   атрибуцией; в карточке — Radar (`GET /v1/radar/token/{mint}`, голос `POST /v1/radar/votes` только с SGT) и живой
   поток `WS /v1/live?pool=`. «Назад» шторки — событие `onOverlayBack` (ADR-0009). Ассистент: `ScrySession` →
   `AssistScreen` (обход `AssistStructure`, только память) → шторка `source: 'assist'`; чипы с цветом из нативного
   `POST /v1/resolve/quick` и OCR скриншота в памяти (A-62) — scry-9t0.9.
2. **Сделка + взвод.** `POST /v1/trade/quote` (порог Arm: ADR-0008 — `arm.floorPct: null` → порог считает сервер, итог в ответе квоты)
   → проверка цены, `[buyTx, armTx]` → замок подписи mint (`use-sign-lock`) → `use-sign-bundle` → кошелёк
   `signAndSendTransactions` → `POST /v1/tx/confirm` (только известные подписи; «статус неизвестен» — без повтора, A-60;
   4xx — `unconfirmed` и ручной «Check again», повтор по ADR-0015) → Guard в `GET /v1/guards`
   (инвалидация guards/positions — `lib/refresh-guards` через `onSigned`/`onRetried` в guard, trade, exit).
3. **Тревога.** Helius `accountSubscribe` на vault пула → detector (S1–S8) → keeper `execute`
   (`scry_guard` → CPI DAMM v2/PumpSwap → SOL владельцу) → FCM `type=alarm` → `ScryMessagingService` →
   `IncomingAlarmActivity` поверх блокировки → TTS → `POST /v1/incidents/{id}/ack` (нативный HTTP по сессии
   из `ScryNative.setSession`; авторизация installToken — ADR-0007). «Выйти 100/50%» → разблокировка →
   `scry://exit?incident=&pct=` → `MainActivity`, маршрут `exit` (`features/incident`) → `POST /v1/exit/prepare`
   (`target: incident`) → превью → кошелёк → `tx/confirm`. Пропущенные звонки (нет ack) — голосовая почта в History.
   FCM-токен сервер получает из `POST /v1/devices` (JS при старте рантайма и при новом токене).
4. **Учебная тревога.** `POST /v1/drill/setup` (devnet токен + пул DAMM v2 + 0.05 SOL) → поток 2 →
   `POST /v1/drill/{id}/start` → replay drill pack → drill authority выводит LP → поток 3.
5. **Пузырь (ADR-0013).** Закрепления JS (≤5, MMKV; Pin в X-Ray, переключатель в настройках) → `startBubbleSync` →
   `bubble.show(pins)` (идемпотентно) / `hide()` → `BubbleService`; тап по кружку →
   `OverlayActivity` с `source: 'bubble'` (поток 1); меню пузыря → событие `onBubble` (`unpin` | `hidden`) → хранилище закреплений.
6. **Квитанция.** X-Ray «Save receipt» → `POST /v1/receipts` (подпись сервера) → локальный список (MMKV) →
   по желанию memo-транзакция из ответа → поток подписи 2 → `receipt/[hash]`, список в History. Share card — PNG
   1080×1350 через системный share со ссылкой на квитанцию.
7. **Discover.** `GET /v1/discover?filter=` (5 фильтров §5.10) → список с вердиктом → X-Ray приложения.

## Параллельные потоки (SPEC §13.3)

A `native` → B `mobile` — naezo; C `server` → D `guard` — artem. Стык A/B — JS API `scry-native` (§4.2,
`apps/mobile/modules/scry-native/index.ts`; расширения — ADR-0009 `addOverlayBackListener`, ADR-0013
`bubble.addListener`, `Pin.symbol`; ADR-0020 `shareImage`); Kotlin-копии контракта сверяет INV-11 (ADR-0010). Стык B/C — `@scry/shared`;
стык C/D — IDL.

## Решения

См. `adr/`. Accepted: ADR-0001 (ADR), ADR-0002 (TS-тулчейн), ADR-0003 (монорепо, стек, verify),
ADR-0004 (Gradle-зависимости `scry-native`), ADR-0005 (JUnit в `scry-native`), ADR-0006 (`expo-asset`),
ADR-0009 («назад» шторки нативно), ADR-0010 (Kotlin-копии контракта, INV-11), ADR-0012 (Seeker Connect),
ADR-0013 (события пузыря, `Pin.symbol`), ADR-0014 (машинные проверки границ: кошелёк, классификатор ошибок, граф фич),
ADR-0015 (идемпотентный `tx/confirm`), ADR-0016 (`ago` — целые секунды, форматирует клиент),
ADR-0007 (ack инцидента по installToken), ADR-0008 (порог Arm по умолчанию считает сервер, `floorPct` nullable),
ADR-0011 (`RadarSummary.savingFlagIds`), ADR-0020 (`scry-native.shareImage` вместо expo-sharing),
ADR-0021 (дизайн-система v2: токены, Geist, только тёмная тема, анимации reanimated/ValueAnimator; макеты — `docs/design/v2`),
ADR-0022 (пуш без звонка `NoticePush` L1/L2, повторный `alarm` по инциденту без второго звонка),
ADR-0023 (виджет — нативный `RemoteViews`, плитка `ScryTileService` + `ClipboardProbeActivity`),
ADR-0024 (поля макетов v2 в X-Ray и сделке — необязательные: `price1h`, `liveFlow`, вердикт и PnL кошелька, RWA, `feeUsd`, `fill`). Серверные ADR artem (0017+) — в `adr/`.
Proposed: ADR-0019 (голос Crowd Radar без SGT — `weighted: false`, `radarVote.auth: jwt`).
