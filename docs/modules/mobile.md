# Модуль mobile (RN UI)

- Владелец: naezo (см. OWNERS)
- Пути: `apps/mobile/` (кроме `modules/scry-native/`)
- Контракты: `@scry/shared` (DTO API v1), JS API `scry-native` (§4.2)
- Связанные ADR: ADR-0003, ADR-0006 (`expo-asset`), ADR-0009 («назад» шторки — `addOverlayBackListener`, без `BackHandler`),
  ADR-0012 (Seeker Connect, scry-9t0.19), ADR-0013 (`onBubble`, scry-9t0.11), ADR-0014 (границы: кошелёк, ошибки, граф фич), ADR-0007 (ack по installToken),
  ADR-0008 (порог Arm auto, scry-9t0.38), ADR-0011 (`savingFlagIds`, scry-9t0.17), ADR-0015 (повтор `tx/confirm`), ADR-0016 (`ago` — секунды, scry-9t0.37)

## Назначение

Поток B. Приложение на шаблоне `expo-kit-wallet`: экраны expo-router в `MainActivity` и шторка
`ScryOverlay` в `OverlayActivity` с собственным стеком `Resolve → XRay → Trade → ArmGuard` (§4.5).
SPEC: §4.5–4.9, §4.11–4.14 (285–387), §8.1–8.2 (858–897), §9 UI (918–955), §11.5 (1023–1026).

## Публичный API

Маршруты (§4.5): `onboarding/[step]`, `(tabs)/scan|shields|discover|history|settings` (Scan — дом, `features/scan`), `sandbox`, `drill`,
`xray/token/[mint]`, `xray/wallet/[address]`, `xray/ticker/[symbol]`, `xray/rwa/[id]`, `incident/[id]`,
`receipt/[hash]`, `exit` (из Red Phone `scry://exit?incident=&pct=`, §4.10 п.5; экран — `features/incident`), `judge` (быстрый путь жюри, `features/onboarding/ui/judge-screen`), `design` (каталог примитивов `lib/ui`, `scry://design`, ADR-0021). Deep links `scry://…`
(§4.3.5, A-49; хост `sign` зарезервирован под запасной путь подписи спайка S1, §4.5 — маршрута нет). Корни RN: `MainActivity` — expo-router (`src/app/_layout.tsx`),
`OverlayActivity` — `ScryOverlay` (`src/overlay-entry.tsx`, `AppRegistry`). Оба под `AppProviders`
(`features/core/data-access/app-providers.tsx`): один QueryClient, кластер и кошелёк на рантайм, `overlay` — прозрачный фон.

Внутренняя раскладка (шаблон, ASSUMPTIONS A-27): `src/app/` — экраны expo-router; `src/features/<f>/{data-access,ui,util}`:
`bubble` (Pin в X-Ray, закреплённые ≤5 в MMKV, переключатель пузыря в настройках, события `ScryNative.bubble`; `startBubbleSync` один раз на рантайм из `AppProviders`), `overlay` (шторка: свой лист на View + PanResponder, `@gorhom/bottom-sheet` не используется; карточки xray/trade/guard — `lazy`),
`xray` (карточки, Radar: голос любому вошедшему, без SGT — unweighted (ADR-0019), `ui/skr-tip` — чаевые SKR 10/50/100 на подтверждённый флаг, замок `tip:<flagId>`, §9.4–9.5, ADR-0011, живой поток `WS /v1/live`, share card PNG), `incident` (инцидент, экран `exit`),
`receipt` (Save receipt, список в MMKV, memo-фиксация, `receipt/[hash]`), `history` (инциденты, голосовая почта, квитанции), `sandbox`, `wallet` (`use-wallet`: Seeker Connect на Seeker, иначе MWA через `connectAnd` + `util/keep-signatures`, ADR-0012, A-63; SIWS, `use-wallet-session`, `wallet-busy`; `wallet-identity` общий для обеих Activity; подпись — `use-sign-bundle` + `util/sign-bundle` (батчи, `settleSign`, `outcomeKey`, `canResetOutcome`, ручной повтор txConfirm); замок — `use-sign-lock` (`useSignLock(mint)` — Trade/Arm, `useSignLocks(ids)` — Щиты `guard:<id>`, Exit `exit:<incident>`) + `util/sign-lock`; UI итога — `ui/sign-error-text` (модель — `util/sign-error-view`), `ui/confirm-retry`, `ui/pending-explorer-link`), `cluster` (devnet/mainnet, MMKV),
`settings` (`ui/skr-status` — ликвидный баланс SKR и ссылка на стейк, §9.5), `shell`, `core`, `trade`, `guard` (ArmGuard, Shields, позиции; `refreshGuards` — в `lib/refresh-guards` для trade/exit), `drill`, `onboarding` (+ баннер прав и «SCRY больше не ассистент», A-61), `discover`.
`src/lib/`: `api/` (`client.ts` — клиент по таблице `routes` из `@scry/shared`, auth и refresh по 401, `apiBase`;
`secure-store.ts` — единственный экземпляр `api`; `session.ts` — `ensureInstall`, `ensureDevice` (`POST /v1/devices`), SIWS;
`native-sync.ts` — `setSession` в натив; `storage.ts` — `TokenStore`; `rpc.ts` — RPC-прокси сервера; `fixtures.ts` — мок по `EXPO_PUBLIC_API_MOCK=1`),
`storage` (единственный MMKV `mobile`, `appStorage`), `i18n` (`t()`, `shortAgo`, `en.ts` + `ru.ts`; язык фиксируется на старте по `Intl`-локали, его же получают `setSession` и `POST /v1/devices`; нет ключа в ru → en), `attribution` (`CoinGeckoAttribution` — логотип CG-Lockup из Brand Kit `assets/coingecko/` + текст, `ComputedBySCRY`), `format` (+ `ellipsify`, `formatError` — текст ошибки для UI, без wallet), `level-view`, `chart`, `refresh-guards` (инвалидация guards/positions после подписи),
`recent-scans` (недавние сканы в MMKV, ≤20; запись при каждом открытии X-Ray, читает Scan и History «Scans»), `sensitivity` (чувствительность по умолчанию в MMKV, `useSensitivity`), `ui/` — примитивы дизайна v2 (ADR-0021): `tokens`, `text`, `button` (`Button`, `HoldButton` 1,5 с), `controls` (`Segmented`, `Slider`, `Switch`, `Chip`), `fact-row` (`FactRow`, `FactList`), `badge`, `page-header`, `screen` (`Screen` с `back`), `tab-page`, `tab-bar`, `motion` (`BlinkDot`, reduced motion — конечное состояние), `states`, `action-tile`, `icons`, `price-chart`; цвета и отступы экранов — только из `tokens`. Межфичевые импорты разрешены (шторка собирает карточки xray/trade/guard);
общие форматтеры и хранилища — в `lib/` (scry-0ow.45). Циклов между фичами нет (INV-12, `lib/feature-graph.test.ts`): `cluster` не знает `wallet` (`mainnet-rpc`, `util/net-of` — в `cluster`);
направления guard→xray и trade→xray (`xrayTokenQuery`; trade берёт символ токена из того же кэша), `xray` про `guard` не знает: «уже под защитой» считает шторка (`overlay-root`) и передаёт `XrayTokenCard` пропом `armed`;
`explorerTxUrl`/`explorerAddressUrl` — в `lib/explorer` (без SDK), фичи берут оттуда.
SDK кошелька: `@wallet-ui/react-native-kit` — только `wallet`, `cluster`, `core`;
Seeker Connect — только `wallet`; остальные фичи берут `use-wallet`/`use-sign-bundle`/`use-wallet-session` (ADR-0012).
`scry-native` импортируется относительным путём `modules/scry-native`; из `util/` — только типы.

## Зависит от

`@scry/shared`, `scry-native`, сервер `apps/server` по HTTP (до готовности — мок на фикстурах).

## Заметки для воркера

- Любая поверхность с рыночными данными рендерит `CoinGeckoAttribution`; вердикт/скор — `ComputedBySCRY` (§4.13);
  в PNG share card — те же тексты атрибуции (логотип — scry-0ow.18).
- Все строки — через `t()`; новый ключ — сразу в `en.ts` и `ru.ts` (`i18n.test.ts` сверяет ключи и плейсхолдеры). `ago` — секунды (ADR-0016): `t()` форматирует число через `shortAgo` из `lib/i18n`, строку отдаёт как есть (переходный период до scry-g9b). Цвет вердикта дублируется текстом и иконкой (§11.5).
- Только `signAndSendTransactions`, никогда `signTransactions` (§1.2, §4.7).
- Логика — vitest в `src/lib` и `features/*/util`; экраны проверяют Maestro-флоу лида (`e2e/maestro/`).
- Нативные вызовы без JS (ack Red Phone) работают по сессии из `ScryNative.setSession` — её обновляет JS
  при смене installToken/JWT/локали (`lib/api/native-sync.ts`); FCM-токен уходит в `POST /v1/devices` (`ensureDevice`).
- Ошибки кошелька разбирает `features/wallet/util/wallet-error.ts` (`classifyWalletError`, единственная точка разбора: отмена, отказ, «статус неизвестен» —
  повтор покупки запрещён, too-many; MWA и Seeker Connect, A-60; ошибки MWA после отправки запроса — тоже «статус неизвестен», A-63);
  текст итога — `wallet/ui/sign-error-text.tsx`. Деньги (Buy, Arm, Exit, Щиты) идут через замок подписи `use-sign-lock`:
  своих флагов «уже отправлено» в карточках не заводить.
  Своих проверок `code` в карточках не заводить: `wallet-error` вне `features/wallet` не импортируется (depcruise `wallet-errors-only-in-wallet`, ADR-0014);
  `SignErrorText` принимает `failedKey` и `msg` (receipt: `receipt.failed_msg`, WRONG_CLUSTER).
