# BRIEF: scry

> Первое, что читает агент вместо ТЗ. Детали — по `INDEX.md` в нужный раздел `SPEC.md`.
> Источники: `SPEC.md` (ТЗ, правда), `sources/PRODUCT.md` (PRD), `sources/HACKATHON.md`, `sources/tracks/seeker-mobile-apps.md`.

## Продукт

SCRY — «Circle to Search для Solana» на Android/Seeker. Системный X-Ray-оверлей поверх Telegram, X,
скриншотов: вызывается выделением текста (PROCESS_TEXT), «Поделиться», жестом ассистента, пузырём.
Распознаёт адрес/тикер/кошелёк/ссылку и за ≤ 2 с показывает вердикт SCRY (`CLEAN/CAUTION/DANGER`,
скор, фраза-диагноз, факты с источником CoinGecko): оригинал или клон, вывод LP, сливы инсайдеров,
честность шиллера. Из шторки — защищённая покупка (проверка цены против CoinGecko) и взвод
Escape Hatch: on-chain программа `scry_guard` с SPL-делегатом на PDA может только продать токен в
SOL/USDC на кошелёк владельца. При раге keeper исполняет выход, телефон звонит поверх блокировки
(Red Phone, TTS). Режим судьи: песочница-чат + учебная тревога (Rug Drill) на devnet. (PRODUCT §1–5, SPEC §1–4)

## Хакатон (Long Tail, CoinGecko × Superteam), трек Seeker Mobile Apps

- **Сроки (UTC):** форма на ключ CoinGecko Analyst — до **12 Dec 23:59** (нужен профиль Earn);
  сабмит — до **15 Dec 23:59:59**; наш срок готовности всего сдаваемого — **15 Dec 12:00**.
- **Сдать:** публичный GitHub; APK в GitHub Release (ссылка из README); видео ≤ 3 мин с wallet flow
  (эмулятор + Fake Wallet допустим); README: запуск, `.env.example`, «How CoinGecko API is used»,
  «How Solana Mobile is used», 2–4 скриншота/GIF; форма; пост в X (@coingecko_api @superteam @solanamobile).
- **Жёстко:** шаблон `npx solana-mobile@latest create` (Expo/RN/Kotlin, не PWA); connect + sign через
  MWA или Seeker Connect работает из APK; ключей нет в APK и репо (прокси на сервере); CoinGecko —
  ядро продукта; атрибуция CoinGecko на каждой поверхности с данными; свои скоры помечены «Computed by
  SCRY, not a CoinGecko field»; только новая работа с 1 Dec; devnet или mainnet.
- **Дисквал/игнор:** моки без билда, фейковые данные, утёкшие ключи, заявленные интеграции без кода,
  перекрашенный шаблон/рецепт Builder Kit, wallet flow не работает из APK.
- **Судейство (без весов):** Usefulness · CoinGecko data at work · Execution (судья ставит APK по README,
  делает connect + sign) · Solana integration · Design & demo. Бонусы: SKR, SGT, готовность к dApp Store.
- **API:** Analyst — 500k вызовов/мес, 500 RPM, REST + WS (10 сокетов, 0.1 кредита/сообщение);
  `https://pro-api.coingecko.com/api/v3`, заголовок `x-cg-pro-api-key`, env `COINGECKO_API_KEY`.

## Scope по эшелонам и что реально успеваем к 15 Dec

Отметки: ✅ — делаем (веха), ⚠️ — урезанно, ❌ — вне дедлайна.

**Must (Эшелон 1, PRODUCT §8):**
- ✅ M1 Входы: PROCESS_TEXT, share текста и картинки (+OCR ML Kit) → `OverlayActivity`; deep links.
  ⚠️ M2 жест ассистента (S2) и пузырь — если M1 закрыта. ❌ клипборд-плитка в M1.
- ✅ M1 Распознавание: полный/обрезанный адрес, тикер, кошелёк, ссылки (TS, `packages/shared`).
  ⚠️ M2 Kotlin-грамматика — только для ассистента.
- ✅ M1 X-Ray токена: быстрый + глубокий вердикт, факты с источниками, клоны, атрибуция.
  ✅ M1 Shiller X-Ray (кошелёк) и RWA (`$NVDA`). ⚠️ M2 Post-Time Alignment, живой поток (WS).
  ⚠️ M2 карточка для шаринга (PNG).
- ✅ M1 Guarded Trade на **devnet** (DAMM v2 учебный пул) с проверкой цены; ⚠️ M2 mainnet (Jupiter).
- ✅ M1 Escape Hatch: arm/cancel/execute, Ступень A; ⚠️ Ступень B и PumpSwap CPI — по итогам S5.
- ✅ M1 Red Phone: FCM → `IncomingAlarmActivity` поверх блокировки, TTS, `Test call`.
- ✅ M1 Режим судьи: песочница (5 постов, A-101) + учебная тревога devnet (§8.2) на одном drill pack.
- ⚠️ M2 SGT Crowd Radar (голос), квитанции, чаевые SKR. ❌ SKR-стейкинг, Rug-Bounty.
- ✅ M1 атрибуция и маркировка; ⚠️ M3 пакет dApp Store (делает человек).

**Should (Эшелон 2):** ⚠️ M2 голосовая почта инцидентов, Discover; ❌ виджет, плитка QS,
мониторинг стейка SKR, калибровка детектора (`CALIBRATION.md`).
**Could (Эшелон 3):** ❌ всё (Blinks/Solana Pay, трежери компаний, Core-Telecom, Rug-Bounty).

## Стек (SPEC §3.3)

- pnpm-монорепо (`node-linker=hoisted`): `apps/mobile`, `apps/server`, `packages/shared`,
  `programs/scry-guard`, `tools/drill-capture`, `drill-packs/`, `infra/` (ADR-0003).
- Мобильное: шаблон `expo-kit-wallet` (Expo ~58, RN 0.88, `@solana/kit`, `@wallet-ui/react-native-kit`,
  react-query, Seeker Connect, `skr-genesis-token`); dev build, не Expo Go; Expo Module `scry-native`
  (Kotlin) + config plugin; ML Kit OCR; FCM без `@react-native-firebase`.
- Сервер: Node 22, TS, Fastify 5, zod, Drizzle, Postgres 16, Redis 7, `@coingecko/coingecko-typescript`,
  `@solana/kit`, `firebase-admin`, `@meteora-ag/cp-amm-sdk`, `@pump-fun/pump-swap-sdk`.
- On-chain: Anchor (Rust), тесты LiteSVM. RPC — Helius. Своп mainnet — Jupiter API v2.
- Хостинг: VPS + docker compose (caddy, api, worker, postgres, redis). Тесты: Vitest, anchor test, Maestro.

## Вехи (детали — `docs/state/MILESTONES.md`)

| Веха | Срок (UTC) | Суть |
| --- | --- | --- |
| M0 | 12 Dec 08:00 | Монорепо, шаблон, контракт `packages/shared`, скелеты модулей, CI, спайки |
| M1 | 14 Dec 06:00 | Демо-ядро Must: сценарий PRODUCT §6 целиком на devnet |
| M2 | 14 Dec 22:00 | Should/урезанное: ассистент, пузырь, радар/квитанции/SKR, mainnet-покупка |
| M3 | 15 Dec 12:00 | Сабмит: README, APK-релиз, скриншоты, видео, форма, пост; сдача ≤ 15 Dec 18:00 |

## Объём половин (задачи по вехам, оценка фазы 0)

| Половина | M0 | M1 | M2 | M3 | Итого |
| --- | --- | --- | --- | --- | --- |
| naezo: A+B (`apps/mobile`), `packages/shared`, корень | 8 | 15 | 9 | 4 | 36 |
| artem: C+D (`apps/server`, `programs/scry-guard`, `tools/drill-capture`, `drill-packs`, `infra`) | 9 | 24 | 7 | 3 | 43 |

Перекос ≈ 18% в сторону artem, на границе порога; C+D к тому же технически рискованнее (CPI в DEX,
детектор). Предложение (утверждает человек): перенести `tools/drill-capture` + `drill-packs/`
(≈3 задачи M1) на naezo — выровняет до ≈ 39/40. OWNERS пока по исходному решению.

## Главные риски

1. **Срок 3.5 дня на ТЗ «полной реализации».** Режем до сценария демо (PRODUCT §6); всё вне — ❌.
2. **Нет устройства/эмулятора у агентов по умолчанию.** Нативное (overlay, звонок, MWA из шторки) не
   проверить без эмулятора API 35 + Fake Wallet. Ставим Android SDK + эмулятор локально (ASSUMPTIONS A-1);
   APK собирает CI.
3. **Ключи и аккаунты** (CoinGecko до 12 Dec 23:59, Helius, Firebase, VPS + домен) — только люди;
   без них X-Ray на живых данных и Red Phone по FCM не демонстрируются.
4. **CPI из `scry_guard` в PumpSwap/DAMM v2** (S5) — может не взлететь; фолбэк: только DAMM v2.
5. **MWA из translucent `OverlayActivity`** (S1) и второй RN root (S8) — фолбэк: подпись через `MainActivity`.
6. **Контракт между половинами** — `packages/shared` (zod DTO); дрейф = поломка демо. Меняется только ADR.
