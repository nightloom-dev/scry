# Модуль mobile (RN UI)

- Владелец: naezo (см. OWNERS)
- Пути: `apps/mobile/` (кроме `modules/scry-native/`)
- Контракты: `@scry/shared` (DTO API v1), JS API `scry-native` (§4.2)
- Связанные ADR: ADR-0003, ADR-0006 (`expo-asset`), ADR-0009 («назад» шторки — `addOverlayBackListener`, без `BackHandler`),
  ADR-0012 (Seeker Connect, scry-9t0.19), ADR-0013 (`onBubble`, scry-9t0.11); proposed — ADR-0007 (ack по installToken),
  ADR-0008 (порог Arm), ADR-0011 (`savingFlagIds`, scry-9t0.17)

## Назначение

Поток B. Приложение на шаблоне `expo-kit-wallet`: экраны expo-router в `MainActivity` и шторка
`ScryOverlay` в `OverlayActivity` с собственным стеком `Resolve → XRay → Trade → ArmGuard` (§4.5).
SPEC: §4.5–4.9, §4.11–4.14 (285–387), §8.1–8.2 (858–897), §9 UI (918–955), §11.5 (1023–1026).

## Публичный API

Маршруты (§4.5): `onboarding/[step]`, `(tabs)/shields|discover|history|settings`, `sandbox`, `drill`,
`xray/token/[mint]`, `xray/wallet/[address]`, `xray/ticker/[symbol]`, `xray/rwa/[id]`, `incident/[id]`,
`receipt/[hash]`; `exit` (из Red Phone `scry://exit?incident=&pct=`, §4.10 п.5) — scry-0ow.42. Deep links `scry://…`
(§4.3.5, A-49). Корни RN: `MainActivity` — expo-router (`src/app/_layout.tsx`),
`OverlayActivity` — `ScryOverlay` (`src/overlay-entry.tsx`, `AppRegistry`). Оба под `AppProviders`
(`features/core/data-access/app-providers.tsx`): один QueryClient, кластер и кошелёк на рантайм, `overlay` — прозрачный фон.

Внутренняя раскладка (шаблон, ASSUMPTIONS A-27): `src/app/` — экраны expo-router; `src/features/<f>/{data-access,ui,util}`:
`bubble` (Pin в X-Ray, закреплённые ≤5 в MMKV, переключатель пузыря в настройках, события `ScryNative.bubble`; `startBubbleSync` один раз на рантайм из `AppProviders`), `overlay` (шторка: свой лист на View + PanResponder, `@gorhom/bottom-sheet` не используется), `xray`, `incident`,
`history`, `sandbox`, `wallet` (`use-wallet`: Seeker Connect на Seeker, иначе MWA, ADR-0012; SIWS; `wallet-identity` общий для обеих Activity), `cluster` (devnet/mainnet, MMKV),
`settings`, `shell`, `core`, `trade`, `guard` (ArmGuard, Shields, позиции), `drill`, `onboarding`, `discover`; `radar` — M2.
`src/lib/`: `api/` (`client.ts` — клиент по таблице `routes` из `@scry/shared`, auth и refresh по 401, `apiBase`;
`secure-store.ts` — единственный экземпляр `api`; `session.ts` — `ensureInstall`, `ensureDevice` (`POST /v1/devices`), SIWS;
`native-sync.ts` — `setSession` в натив; `rpc.ts` — RPC-прокси сервера; `fixtures.ts` — мок по `EXPO_PUBLIC_API_MOCK=1`),
`storage` (единственный MMKV `mobile`, `appStorage`), `i18n` (`t()`), `attribution` (`CoinGeckoAttribution`, `ComputedBySCRY`), `format` (+ `ellipsify`), `level-view`, `chart`,
`ui/` (`LevelBadge`, `chip`, `PriceChart`). Межфичевые импорты разрешены (шторка собирает карточки xray/trade/guard);
общие форматтеры и хранилища — в `lib/` (scry-0ow.45). Циклов между фичами нет: `cluster` не знает `wallet` (`mainnet-rpc`, `util/net-of` — в `cluster`), `SettingsWallet` живёт в `wallet/ui`.
`scry-native` импортируется относительным путём `modules/scry-native`; из `util/` — только типы.

## Зависит от

`@scry/shared`, `scry-native`, сервер `apps/server` по HTTP (до готовности — мок на фикстурах).

## Заметки для воркера

- Любая поверхность с рыночными данными рендерит `CoinGeckoAttribution`; вердикт/скор — `ComputedBySCRY` (§4.13).
- Все строки — через `t()`; EN сразу, RU в M3. Цвет вердикта дублируется текстом и иконкой (§11.5).
- Только `signAndSendTransactions`, никогда `signTransactions` (§1.2, §4.7).
- Логика — vitest в `src/lib` и `features/*/util`; экраны проверяют Maestro-флоу лида (`e2e/maestro/`).
- Нативные вызовы без JS (ack Red Phone) работают по сессии из `ScryNative.setSession` — её обновляет JS
  при смене installToken/JWT/локали (`lib/api/native-sync.ts`); FCM-токен уходит в `POST /v1/devices` (`ensureDevice`).
- Ошибки кошелька разбирает `features/wallet/util` (отмена, отказ, «статус неизвестен» — повтор покупки запрещён);
  своих проверок `code` в карточках не заводить (scry-0ow.44).
