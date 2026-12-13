# Модуль guard (`scry_guard`)

- Владелец: artem (см. OWNERS)
- Пути: `programs/scry-guard/`
- Контракты: IDL программы (для `server`); Program ID — константа в `@scry/shared`
- Связанные ADR: ADR-0003

## Назначение

Поток D. Anchor-программа Escape Hatch: SPL-делегат на PDA, продажа защищаемого токена только в
SOL/USDC на кошелёк владельца. SPEC: §6 (651–779), инварианты I1–I10 (726–739).

## Публичный API

Program ID: `EZuZWTMjKjnWLRbKCUHMQRSgzppLVWhxAA2SXBKP3jkj` (`declare_id!`; боевой ключ задаёт человек). IDL для сервера:
`programs/scry-guard/idl/scry_guard.json` (копия `target/idl/scry_guard.json` после `anchor build`; тест
`committed_idl_matches_the_fresh_build` краснеет, если копия устарела; обновить: `cp target/idl/scry_guard.json idl/`).

PDA: `Config ["config"]`, `Guard ["guard", owner, mint]`. Аккаунты `Config` и `Guard` — §6.2 SPEC; в `Guard` поля `dex`
и `base_is_a` программа выводит из пула сама. Флаги: W = writable, S = signer.

### Инструкции

| Инструкция | Аргументы | Аккаунты по порядку |
|---|---|---|
| `init_config` | `ConfigParams {keepers[2], paused, allowed_quote_mints[2], exec_fee_bps, treasury}` | admin (W,S), config (W, PDA), program, program_data, system_program |
| `set_config` | `ConfigParams` | admin (S), config (W) |
| `arm` | `ArmParams {floor_q64: u128, stage_b_enabled, b_trigger_bps: u16, protected_amount: u64}` | owner (W,S), config, guard (W, PDA), mint, token_account (W, обязан быть ATA(owner, mint, token_program)), quote_mint, pool, quote_vault, token_program, system_program |
| `update` | `ArmParams` | owner (S), guard (W), mint, token_account (W), token_program |
| `cancel` | - | owner (W,S), guard (W), token_account (W, без проверки типа; адрес = `guard.token_account`), token_program |
| `refresh_reference` | - | owner (S), guard (W), pool, quote_vault |
| `close_stale` | - | signer (S, владелец или keeper), config, guard (W), owner (W), token_account (без проверки типа; адрес = `guard.token_account`) |
| `execute` | `stage: Stage {A, B}`, `min_out_b: u64` | keeper (W,S), config, guard (W), owner (W), mint, quote_mint, token_account (W), temp_in (W), temp_quote (W), pool (W), base_vault (W), quote_vault (W), base_program, quote_program, dex_program, owner_quote (W, опц.), treasury_quote (W, опц.), treasury, associated_token_program, system_program, затем remaining_accounts |

`execute`: `temp_in` = ATA(guard, mint, base_program), `temp_quote` = ATA(guard, quote_mint, quote_program) (создаёт
программа за счёт keeper, закрывает в той же инструкции). `owner_quote` = ATA(owner, quote_mint) нужен только для не-wSOL
quote (создаётся идемпотентно), `treasury_quote` = ATA(config.treasury, quote_mint) только при `exec_fee_bps > 0`
(опциональные аккаунты в IDL; когда не нужны, клиент передаёт program id). `treasury` — всегда `config.treasury`.
`remaining_accounts` (порядок и writable жёсткие; программа сама подставляет флаги и выводимые адреса):
- DAMM v2 (2): `pool_authority` `HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC`, `event_authority` = PDA `["__event_authority"]` DAMM.
- PumpSwap (11): global_config, protocol_fee_recipient, его wSOL ATA (W), event_authority (PDA `["__event_authority"]` pAMM),
  coin_creator_vault_ata (W), coin_creator_vault_authority, fee_config, fee_program `pfeeUxB6…`, pool-v2 (PDA `["pool-v2", base_mint]` pAMM),
  аккаунт #22 fee-программы (правило вывода неизвестно, берётся из живых транзакций), его wSOL ATA #23 (W).
  Программа проверяет только то, что может вывести (event_authority, fee_program, pool-v2); остальное проверяет PumpSwap.
  Любой remaining-аккаунт, равный guard, owner, token_account, temp-аккаунтам, keeper или config, отклоняется.

### События

`GuardArmed {owner, mint, pool, protected_amount}`, `GuardUpdated {owner, mint, protected_amount}`,
`GuardCancelled {owner, mint}` (его же эмитит `close_stale`), `GuardExecuted {owner, mint, stage: u8 (0=A, 1=B), amount_in, amount_out, fee, slot}`
(`amount_out` — выручка владельца после комиссии).

### Ошибки (`GuardError`, коды с 6000 по порядку)

NotAdmin 6000, BadFee 6001 (не используется), QuoteMintNotAllowed 6002, BadDex 6003, BadPool 6004, ZeroAmount 6005, BadParams 6006,
DangerousExtension 6007, NotKeeper 6008, Paused 6009, DelegateMismatch 6010, NothingToSell 6011, SlippageExceeded 6012,
StageBNotTriggered 6013, BadAccounts 6014, MathOverflow 6015, NotStale 6016, FeeTooHigh 6017, NotAta 6018, WrongTokenProgram 6019.

### Поведение

- `arm`: пул должен принадлежать PumpSwap или DAMM v2 (по владельцу аккаунта), иметь дискриминатор `Pool`, base-минт пула = `mint`,
  quote-минт пула = `quote_mint` из `allowed_quote_mints`, `quote_vault` = vault пула; `dex` и `base_is_a` выводятся из пула.
  Минты проходят проверку расширений Token-2022 (permanent delegate, transfer hook, pausable, non-transferable, transfer fee > 0).
  `ConfidentialTransfer` не отвергается (открытый вопрос). `approve_checked` перезаписывает прежнего делегата токен-аккаунта.
- `update`: те же проверки порога и Ступени B, что в `arm`; повторный `approve_checked` на новый объём.
- `cancel`: `token_program` должен быть владельцем `token_account` (закрытый аккаунт принимает любую; иначе `WrongTokenProgram`). Закрывает Guard (рента владельцу); `revoke` только если текущий делегат — Guard (чужого делегата не трогает). Если владелец закрыл токен-аккаунт, он считается устаревшим: revoke пропускается, Guard закрывается. Замороженный аккаунт: токен-программа отвергает revoke, поэтому `cancel` его пропускает и всё равно закрывает Guard. Делегирование, оставшееся на замороженном аккаунте, безвредно: аккаунта Guard больше нет, `execute` не на чем запускать, а PDA подписывает только внутри этой программы (тест `a_frozen_account_cancelled_and_thawed_later_cannot_be_executed`). Пауза не мешает (I8).
- `refresh_reference`: подписывает **владелец Guard**, не keeper (отклонение от SPEC 6.3; запись допущения - у лида). Мгновенный баланс vault можно атомарно раздуть (покупка, refresh, продажа обратно) и открыть Ступень B, поэтому keeper поднимать эталон не может. `reference = max(reference, баланс vault)`, vault сверяется с пулом.
- `close_stale`: keeper или владелец; устарел (SPEC 6.3) = токен-аккаунт закрыт или чужой, делегат не Guard, делегированная сумма или баланс равны нулю. Заморозка не делает Guard устаревшим.
- Комиссия: `exec_fee_bps <= MAX_EXEC_FEE_BPS = 100` (1%), проверяется в `init_config` и `set_config` (`FeeTooHigh`).
- `arm` принимает только ATA владельца (его можно закрыть и создать заново по тому же адресу), а ещё отвергает минт с `DefaultAccountState = Frozen` (временный input-аккаунт создавался бы замороженным).
- Проверка `out >= min_out` после свопа в `execute` защитная: DEX сам держит `min_out`, с реальными бинарниками она не срабатывает и отдельного теста нет.
- PumpSwap: ATA получателя комиссии = ATA(fee recipient, quote_mint) проверяется программой.
- `execute`: SPEC §6.4. Порог A: `min_out = max(1, amount*floor_q64 >> 64)`; B: `vault*10000 <= reference*(10000-b_trigger_bps)`,
  `min_out = max(min_out_b, 1)`. Выручка считается разницей баланса `temp_quote` до и после свопа (пожертвование на temp-аккаунт не в счёт);
  остаток на `temp_in` (непроданное или пожертвование третьего лица) возвращается на токен-аккаунт владельца, чтобы нельзя было заблокировать закрытие.
  wSOL: `close_account(temp_quote -> owner)` (владелец получает нативный SOL, включая ренту temp_quote, которую платил keeper);
  иначе перевод всего баланса на ATA владельца. Комиссия (`exec_fee_bps`) уходит в ATA казны до расчёта с владельцем.
  Остаточное делегирование (если `delegated_amount` был больше проданного) остаётся на Guard-PDA без Guard-аккаунта: безвредно, owner может `revoke`.
- CPI: DAMM v2 `swap2` (ExactIn, `swap_mode = 0`), PumpSwap `sell`; Guard-PDA подписывает как «пользователь» DEX и как делегат.

### Compute units (LiteSVM, реальные бинарники DEX)

Замеры `execute`, CU гуляют из-за поиска bump; диапазоны по прогонам автора и ревьюера: DAMM v2 wSOL 91k-154k; DAMM v2 USDC 116k-186k (с комиссией до ~186k);
PumpSwap wSOL 165k-186k. Keeper всегда запрашивает `set_compute_unit_limit` 300 000 явно (дефолтные 200k оставляют мало запаса).

### Известные ограничения

- `ConfidentialTransfer` не отвергается: своп с таким минтом упадёт, токены останутся у владельца.
- `TransferFeeConfig` с 0 bps не отвергается, хотя его авторитет может поднять комиссию позже: тогда `execute` упадёт, токены у владельца.
- `set_config` не меняет `admin` (ротации admin нет).
- `base_is_a = true` (DAMM v2, база - токен A) ни разу не прогонялась через реальный пул: учебный пул для devnet брать в проверенной ориентации (база - токен B, quote - токен A).
- Freeze authority минта может позже переключить `DefaultAccountState` в Frozen (проверяется только при `arm`) или заморозить ATA владельца: `execute` тогда падает, пока аккаунт заморожен (создание временного input-аккаунта или перевод). Заморозка только приостанавливает `execute`: Guard остаётся, после разморозки защита работает снова (keeper закрыть его не может: `close_stale` вернёт `NotStale`). Пока аккаунт заморожен, владелец может `cancel` (рента возвращается), но перевзвести защиту нельзя.
- `arm` и `refresh_reference`, подписанные владельцем, можно зажать в сэндвич между транзакциями бандла (раздутый vault в момент `arm` задаёт завышенный эталон Ступени B; защита - только сервер, который собирает транзакцию и проверяет цену).
- CU: разброс большой (поиск bump PDA/ATA со случайными ключами). Наибольшие значения: DAMM v2 с wSOL, Ступень A, 118k (8 прогонов `execute` в LiteSVM; Ступень B 123k), ревьюер видел 154k в одном прогоне; DAMM v2 USDC с комиссией до 186k; PumpSwap до ~186k. Лимит keeper 300k задаётся явно.
- Ошибки нельзя классифицировать по одному номеру: DEX возвращает те же 6002/6004 через CPI, что и наши `QuoteMintNotAllowed`/`BadPool`. Смотреть id упавшей программы в логах (`Program <id> failed`): наш Program ID или DEX.
- Ступень B читает мгновенный баланс vault, а `min_out_b` задаёт keeper: keeper с базовыми токенами в одной транзакции [продажа токена в пул, `execute(B, 1)`, обратная покупка] отдаёт владельцу около -61% против честной Ступени A. Пол Ступени B от владельца (доля от `floor` Ступени A, задаётся при `arm`) не сделан: меняет `ArmParams`, IDL, сборку `arm` на сервере и контракт `@scry/shared` (решение через ADR); пока известное ограничение.
- Один пул каждого DEX проверен на дампе; PumpSwap #22 без правила вывода, список аккаунтов может измениться.

### init_config и деплой

`init_config` привязан к upgrade authority программы: `program_data.upgrade_authority_address == admin`, поэтому первым вызвать
может только владелец ключа обновления; PDA `config` создаётся один раз. Порядок деплоя: деплой, затем `init_config` с ключом
upgrade authority (на mainnet - Squads), затем проверить `config.admin` и keepers; при передаче upgrade authority мультисигу
`set_config` остаётся за `config.admin`.

### Тесты

`anchor test`: `programs/scry-guard/tests/src/{guard,execute,idl}.rs`. Инварианты SPEC 6.6 - тесты с префиксом `iN_` в `execute.rs`/`guard.rs`
(I1-I8, I10 в `execute.rs`/`guard.rs`, I9 в `guard.rs`).

## Зависит от

PumpSwap `pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA`, DAMM v2 `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG`
(CPI), SPL Token / Token-2022. Тесты — LiteSVM с дампами mainnet.

## Заметки для воркера

Каждый инвариант I1–I10 покрыт тестом (AC-15).

## Сборка и тесты

`cd programs/scry-guard && anchor test` (Anchor CLI 1.2.2): собирает `.so`, затем `cargo test -p tests`
(LiteSVM 0.18.4, без валидатора: `skip_local_validator = true` в Anchor.toml, кошелёк не нужен).
Крейты: anchor-lang/anchor-spl 1.2.2 (solana v3), litesvm 0.18.4; тесты — solana-keypair 3,
solana-signer 3, solana-message 4, solana-transaction 4, solana-account 4. Program ID пока сгенерирован
сборкой (`target/deploy`, не в git); реальный задаёт человек. Спайк S5 влит в `scry_guard` (scry-0ow.40).
