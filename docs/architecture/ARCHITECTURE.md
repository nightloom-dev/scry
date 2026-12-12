# Архитектура scry

> Фиксируется в M0, проходит апрув на демо M0. Расхождение с кодом разбирает `arch-auditor`.
> Источник: SPEC §3 (80–172), §4.1–4.5, §5.1–5.2, §13.3; решения — ADR-0003.

## Стек

pnpm-монорепо (`node-linker=hoisted`), TypeScript strict, Node 24 для тулинга. Мобильное — шаблон
`expo-kit-wallet` (Expo ~58, RN 0.88, `@solana/kit`, `@wallet-ui/react-native-kit`; на Seeker — `@solana-mobile/seeker-connect-react-native`, ADR-0012; react-query) + Expo
Module `scry-native` (Kotlin). Сервер — Fastify 5, zod, Drizzle, Postgres 16, Redis 7, CoinGecko SDK,
Helius RPC, Jupiter v2, FCM. On-chain — Anchor + LiteSVM. Тесты — Vitest, anchor test, JUnit, Maestro.
Детали и список зависимостей — ADR-0003, `deps.allow`.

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
- `@scry/shared` — лист: не зависит ни от одного приложения (`depcruise:shared-is-leaf`).
- IDL `scry_guard` — внутренний контракт `server` ↔ `guard` (обе — artem); в `@scry/shared` только
  Program ID и статусы Guard.

## Модули

| Модуль | Путь | Назначение | Владелец | Док |
| --- | --- | --- | --- | --- |
| `native` | `apps/mobile/modules/scry-native/` | Поток A. Expo Module (Kotlin): `OverlayActivity`, точки входа, OCR ML Kit, FCM, Red Phone, пузырь, ассистент, права | naezo | `docs/modules/native.md` |
| `mobile` | `apps/mobile/` (кроме `modules/`) | Поток B. RN UI: expo-router экраны, шторка `ScryOverlay`, X-Ray, кошелёк (MWA; на Seeker — Seeker Connect, ADR-0012) и SIWS, сделки, Guard UI, песочница, тревога | naezo | `docs/modules/mobile.md` |
| `shared` | `packages/shared/` | Контракт: zod DTO API v1, константы, грамматика сущностей, тест-векторы, фикстуры | naezo | `docs/modules/shared.md` |
| `server` | `apps/server/` | Поток C. api + worker: CoinGecko, resolver, X-Ray, сделки, guards, детектор, keeper, FCM, drill, SGT/радар | artem | `docs/modules/server.md` |
| `guard` | `programs/scry-guard/` | Поток D. Anchor-программа Escape Hatch, LiteSVM-тесты, деплой | artem | `docs/modules/guard.md` |
| `drill` | `tools/drill-capture/`, `drill-packs/` | Запись drill packs с CoinGecko, replay детектора | artem | `docs/modules/drill.md` |
| `infra` | `infra/` | docker compose, Caddy, `.env.example`, деплой VPS | artem | `docs/modules/infra.md` |
| корень | `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `eslint.config.js`, `.dependency-cruiser.cjs`, `vitest.config.ts`, `.github/`, `.longhaul/verify.toml`; `e2e/` — общий путь (OWNERS), ведёт лид | Монорепо, verify, CI, приёмка | naezo (лид) | ADR-0003 |

## Контракт между половинами

- `packages/shared/src/api/` — zod-схемы запросов/ответов всех эндпоинтов §5.2, `Verdict`/`Fact` §5.5.5,
  ошибка `{ error: { code, message } }`, сообщения WS, payload FCM (`type=alarm|widget`).
- `packages/shared/fixtures/` — эталонные ответы для мок-клиента мобильного (ASSUMPTIONS A-17);
  валидируются схемами в тестах.
- `packages/shared/src/entities.ts` + `test-vectors/entities.json` — грамматика §4.4 (TS; Kotlin — по тем же векторам, scry-9t0.7).
- Фиксируется в M0 (ASSUMPTIONS A-11); изменение — ADR + сообщение соседу + задачи владельцам.

## Потоки данных

1. **X-Ray (M1).** Вход ОС → `OverlayActivity` (нативный скелет до первого кадра RN) → `scry-native` кладёт
   `LaunchPayload` → `ScryOverlay` извлекает сущности (`@scry/shared`; картинка — `recognizeText`) →
   `POST /v1/resolve` → параллельно `GET /v1/xray/token/{mint}` (быстрый) и `/deep` → рендер вердикта с
   атрибуцией; живой поток `WS /v1/live?pool=` (M2). «Назад» шторки — событие `onOverlayBack` (ADR-0009).
2. **Сделка + взвод (M1).** `POST /v1/trade/quote` (порог Arm: ADR-0008, proposed; до accept — 30%, A-45)
   → проверка цены, `[buyTx, armTx]` → кошелёк
   `signAndSendTransactions` → `POST /v1/tx/confirm` → Guard в `GET /v1/guards`.
3. **Тревога (M1).** Helius `accountSubscribe` на vault пула → detector (S1–S8) → keeper `execute`
   (`scry_guard` → CPI DAMM v2/PumpSwap → SOL владельцу) → FCM `type=alarm` → `ScryMessagingService` →
   `IncomingAlarmActivity` поверх блокировки → TTS → `POST /v1/incidents/{id}/ack` (нативный HTTP по сессии
   из `ScryNative.setSession`; авторизация installToken — ADR-0007, proposed). «Выйти 100/50%» → разблокировка →
   `scry://exit?incident=&pct=` → `MainActivity` → `POST /v1/exit/prepare` (`target: incident`) → кошелёк
   (маршрут `exit` в mobile — scry-0ow.42). FCM-токен сервер получает из `POST /v1/devices` (JS при старте
   рантайма и при новом токене).
4. **Учебная тревога (M1).** `POST /v1/drill/setup` (devnet токен + пул DAMM v2 + 0.05 SOL) → поток 2 →
   `POST /v1/drill/{id}/start` → replay drill pack → drill authority выводит LP → поток 3.
5. **Пузырь (M2, ADR-0013).** Закрепления JS → `bubble.show/update(pins)` → `BubbleService`; тап по кружку →
   `OverlayActivity` с `source: 'bubble'` (поток 1); меню пузыря → событие `onBubble` (`unpin` | `hidden`) → JS.

## Параллельные потоки (SPEC §13.3)

A `native` → B `mobile` — naezo; C `server` → D `guard` — artem. Стык A/B — JS API `scry-native` (§4.2,
`apps/mobile/modules/scry-native/index.ts`; расширения — ADR-0009 `addOverlayBackListener`, ADR-0013
`bubble.addListener`, `Pin.symbol`); Kotlin-копии контракта сверяет INV-11 (ADR-0010). Стык B/C — `@scry/shared`;
стык C/D — IDL.

## Решения

См. `adr/`. Accepted: ADR-0001 (ADR), ADR-0002 (TS-тулчейн), ADR-0003 (монорепо, стек, verify),
ADR-0004 (Gradle-зависимости `scry-native`), ADR-0005 (JUnit в `scry-native`), ADR-0006 (`expo-asset`),
ADR-0009 («назад» шторки нативно), ADR-0010 (Kotlin-копии контракта, INV-11), ADR-0012 (Seeker Connect),
ADR-0013 (события пузыря, `Pin.symbol`). Proposed, ждут artem (меняют контракт): ADR-0007 (ack инцидента
по installToken), ADR-0008 (порог Arm считает сервер), ADR-0011 (`RadarSummary.savingFlagIds`).
До accept `routes.ts`/`trade.ts`/`xray.ts` по этим ADR не меняются.
