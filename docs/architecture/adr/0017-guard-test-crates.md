# ADR-0017: Тестовые Rust-крейты для LiteSVM-тестов scry_guard

- Статус: accepted
- Дата: 2026-12-12
- Машина/автор: artem (лид)
- Задача: scry-2ez.14 (скелет scry_guard, LiteSVM-харнесс)

## Контекст

ADR-0003 разрешает для программы `anchor-lang`, `anchor-spl` и `litesvm`. Тесты на LiteSVM 0.18 собирают
транзакции сами: нужны ключи в памяти, сообщение, транзакция и тип аккаунта для `set_account`. После
разбиения `solana-sdk` на отдельные крейты (линия v3/v4) эти типы живут в своих крейтах, а
`deps-allowlist` сверяет каждое имя из `Cargo.toml`, включая dev-зависимости.

## Варианты

1. Пять узких крейтов в `[dev-dependencies]` тестового крейта: `solana-keypair`, `solana-signer`,
   `solana-message`, `solana-transaction`, `solana-account`. В бинарь программы не попадают.
2. Один зонтичный `solana-sdk`: тянет лишнее, версии расходятся с тем, что ждёт litesvm 0.18
   (message 4, transaction 4).
3. Тесты через `solana-test-validator` и TypeScript: медленно, нужен валидатор в CI, расходится с
   ADR-0003 (LiteSVM).

## Решение

Вариант 1. Разрешены только как dev-зависимости `programs/scry-guard/tests`:
`solana-keypair`, `solana-signer`, `solana-message`, `solana-transaction`, `solana-account`.
В зависимости самой программы (`programs/scry-guard/programs/scry-guard/Cargo.toml`) они не добавляются;
любой другой крейт требует нового ADR.

## Последствия

- Инварианты: без новой машинной проверки; `deps-allowlist` уже сверяет имена, ревьюер сверяет, что
  крейты стоят только в `[dev-dependencies]` тестового крейта.
- Зависимости (deps.allow): `solana-keypair`, `solana-signer`, `solana-message`, `solana-transaction`,
  `solana-account` с меткой ADR-0017.
- Затронутые модули и контракты: guard. Контракты и размер программы не меняются.
