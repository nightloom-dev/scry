# ADR-0026: Стек как построен — без SDK CoinGecko, DEX-SDK, графиков и шторок из ADR-0003

- Статус: accepted
- Дата: 2026-12-14
- Машина/автор: naezo (лид)
- Задача: scry-reg.50 (архитектурный аудит перед сабмитом)

## Контекст

ADR-0003 разрешил стек из ТЗ §3.3 заранее, до кода. Часть пакетов так и не понадобилась, и
`deps.allow` разрешал зависимости, которых нет ни в одном манифесте. Проверка `deps-allowlist`
односторонняя: лишние разрешения она не ловит, поэтому расхождение копилось молча.

## Варианты

1. Оставить разрешения «на будущее». Минус: allowlist врёт о стеке, читатель ищет несуществующий код.
2. Зафиксировать стек как построен и вычистить `deps.allow` до фактических манифестов.

## Решение

Вариант 2. Фактический стек отличается от ADR-0003 так:

- **CoinGecko** — собственный клиент на `fetch` (`apps/server/src/cg`): кэш с TTL по эндпоинту,
  общий через Redis дневной бюджет кредитов (`CreditGovernor`), защитный разбор ответов
  (неожиданная форма даёт меньше строк, а не исключение). SDK `@coingecko/coingecko-typescript`
  не нужен: кэш, бюджет кредитов и разбор on-chain документов всё равно свои.
- **DEX** — инструкции DAMM v2 собираются напрямую на `@solana/kit` (`apps/server/src/dex`), покупка
  на mainnet идёт через Jupiter API. `@meteora-ag/cp-amm-sdk` и `@pump-fun/pump-swap-sdk` не нужны.
- **Графики и шторка** — график на `react-native-svg` (`apps/mobile/src/lib/ui`), шторка — нативная
  `OverlayActivity` и `react-native-reanimated` (`apps/mobile/src/features/overlay`). `victory-native`,
  `@shopify/react-native-skia`, `@gorhom/bottom-sheet` не нужны.
- **Локаль** — `Intl` вместо `expo-localization`: без пересборки натива (`apps/mobile/src/lib/i18n`).
- **Шаринг** — `scry-native.shareImage` вместо `expo-sharing` (ADR-0020).
- **e2e** — vitest-проекты и Maestro вместо Playwright (ADR-0002 в этой части заменён ADR-0003).
- **Шаблон `expo-kit-wallet`** — неиспользуемые зависимости шаблона (`@expo/vector-icons`,
  `@solana-mobile/skr-domain`, `@solana-program/memo`) удалены из манифеста.

## Последствия

- Зависимости: из `deps.allow` удаляются строки без манифеста. Вернуть пакет — новый ADR.
- В статусе ADR-0002 сказано, что раскладку и Playwright заменил ADR-0003; статус ADR-0003 ссылается
  на ADR-0020 и этот ADR.
- INV-6 и INV-12 переформулированы под фактические правила depcruise и тест графа фич; проверки не
  меняются.
- Затронутые модули и контракты: нет.
