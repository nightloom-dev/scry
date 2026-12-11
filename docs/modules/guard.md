# Модуль guard (`scry_guard`)

- Владелец: artem (см. OWNERS)
- Пути: `programs/scry-guard/`
- Контракты: IDL программы (для `server`); Program ID — константа в `@scry/shared`
- Связанные ADR: ADR-0003

## Назначение

Поток D. Anchor-программа Escape Hatch: SPL-делегат на PDA, продажа защищаемого токена только в
SOL/USDC на кошелёк владельца. SPEC: §6 (651–779), инварианты I1–I10 (726–739).

## Публичный API

Инструкции §6.3: `init_config`/`set_config`, `arm`, `update`, `cancel`, `refresh_reference`, `execute`,
`close_stale`; события `Guard*`. Аккаунты `Config`, `Guard` (§6.2).

## Зависит от

PumpSwap `pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA`, DAMM v2 `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG`
(CPI), SPL Token / Token-2022. Тесты — LiteSVM с дампами mainnet.

## Заметки для воркера

Каждый инвариант I1–I10 покрыт тестом (AC-15). Спайк S5 до основной разработки.
