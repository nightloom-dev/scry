# ADR-0014: Машинные проверки границ — кошелёк, классификатор ошибок, граф фич

- Статус: accepted
- Дата: 2026-12-12
- Машина/автор: naezo (лид)
- Задача: арх-аудит M2 (scry-9t0.25, scry-9t0.26)

## Контекст

Аудиты M1 и M2 дважды находили одни и те же нарушения, которые ревью пропускало:

- импорт `@wallet-ui/react-native-kit` вне кошелька (`features/incident/util/incident.ts`) — обход границы
  ADR-0012 (Seeker Connect / MWA только через `use-wallet`);
- своя классификация ошибок кошелька вне `features/wallet` (`receipt-screen.tsx`) — третий источник правды
  для денег (A-60);
- циклы между фичами (cluster↔wallet, onboarding↔settings в M1; guard↔xray, xray→receipt→incident→guard в M2).
  `no-circular` в depcruise видит только циклы файлов, не фич.

Для `mobile` также устарела формулировка INV-11: после scry-0ow.43 тест сверяет все Kotlin-копии и содержит мета-кейс.

## Варианты

1. Оставить ревью — уже дважды не сработало.
2. jscpd / eslint-плагины — новые зависимости, медленнее, шумнее.
3. Правила depcruise (уже в ADR-0003) + один vitest-тест графа фич — без новых зависимостей.

## Решение

Вариант 3.

- depcruise, правило `wallet-sdk-only-in-wallet`: `@solana-mobile/seeker-connect-react-native` и
  `@wallet-ui/react-native-kit` импортируются только из `features/wallet`, `features/core`, `features/cluster`.
  Для этого `node_modules` убирается из `options.exclude` (остаётся в `doNotFollow`).
- depcruise, правило `wallet-errors-only-in-wallet`: `features/wallet/util/wallet-error` импортируется только
  изнутри `features/wallet`; остальные показывают итог подписи через `SignErrorText` / хелперы `wallet/ui`.
- INV-12: граф импортов между фичами `apps/mobile/src/features/*` ацикличен; проверка —
  `apps/mobile/src/lib/feature-graph.test.ts` (строит граф по импортам `@/features/<x>` и относительным путям).

Правила вводятся сразу после PR, что устраняют текущие нарушения (`wallet-sdk-only-in-wallet` и `wallet-errors-only-in-wallet` внесены) (иначе verify красный); `.dependency-cruiser.cjs` — путь лида, правило добавляет лид: scry-9t0.25 — граф фич и
`wallet-sdk-only-in-wallet`, scry-9t0.26 — `wallet-errors-only-in-wallet`. Строку INV-12 в INVARIANTS.md лид
добавляет после мержа scry-9t0.25.

## Последствия

- Инварианты: INV-11 — формулировка обновлена (все Kotlin-копии + мета-кейс); INV-12 — после scry-9t0.25.
- Зависимости: нет.
- Затронутые модули: `mobile` (`.dependency-cruiser.cjs`, `features/*`). Контракты не меняются.
