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

## Сборка и тесты

`cd programs/scry-guard && anchor test` (Anchor CLI 1.2.2): собирает `.so`, затем `cargo test -p tests`
(LiteSVM 0.18.4, без валидатора: `skip_local_validator = true` в Anchor.toml, кошелёк не нужен).
Крейты: anchor-lang/anchor-spl 1.2.2 (solana v3), litesvm 0.18.4; тесты — solana-keypair 3,
solana-signer 3, solana-message 4, solana-transaction 4, solana-account 4. Program ID пока сгенерирован
сборкой (`target/deploy`, не в git); реальный задаёт человек. Полная валидация пула — scry-2ez.15.
