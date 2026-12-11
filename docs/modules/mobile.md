# Модуль mobile (RN UI)

- Владелец: naezo (см. OWNERS)
- Пути: `apps/mobile/` (кроме `modules/scry-native/`)
- Контракты: `@scry/shared` (DTO API v1), JS API `scry-native` (§4.2)
- Связанные ADR: ADR-0003

## Назначение

Поток B. Приложение на шаблоне `expo-kit-wallet`: экраны expo-router в `MainActivity` и шторка
`ScryOverlay` в `OverlayActivity` с собственным стеком `Resolve → XRay → Trade → ArmGuard` (§4.5).
SPEC: §4.5–4.9, §4.11–4.14 (285–387), §8.1–8.2 (858–897), §9 UI (918–955), §11.5 (1023–1026).

## Публичный API

Маршруты (§4.5): `onboarding/[step]`, `(tabs)/shields|discover|history|settings`, `sandbox`, `drill`,
`xray/token/[mint]`, `xray/wallet/[address]`, `xray/ticker/[symbol]`, `xray/rwa/[id]`, `incident/[id]`,
`receipt/[hash]`. Deep links `scry://…` (§4.3.5). Корневые компоненты: `ScryApp`, `ScryOverlay`.

Внутренняя раскладка (шаблон, ASSUMPTIONS A-27): `src/app/` — экраны expo-router; `src/overlay/` — шторка; `src/features/<xray|trade|guard|
radar|drill|history|onboarding|sandbox>/`; `src/lib/` — api-клиент (`@scry/shared`, мок по
`EXPO_PUBLIC_API_MOCK=1`), wallet, i18n (`t()`), attribution (`CoinGeckoAttribution`, `ComputedBySCRY`).

## Зависит от

`@scry/shared`, `scry-native`, сервер `apps/server` по HTTP (до готовности — мок на фикстурах).

## Заметки для воркера

- Любая поверхность с рыночными данными рендерит `CoinGeckoAttribution`; вердикт/скор — `ComputedBySCRY` (§4.13).
- Все строки — через `t()`; EN сразу, RU в M3. Цвет вердикта дублируется текстом и иконкой (§11.5).
- Только `signAndSendTransactions`, никогда `signTransactions` (§1.2, §4.7).
- Логика — vitest в `src/lib`; экраны проверяют Maestro-флоу лида (`e2e/maestro/`).
