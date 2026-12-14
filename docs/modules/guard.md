# Module guard (`scry_guard`)

- Owner: artem (see OWNERS)
- Paths: `programs/scry-guard/`
- Contracts: the program IDL (for `server`); the Program ID is a constant in `@scry/shared`
- Related ADRs: ADR-0003

## Purpose

Stream D. The Escape Hatch Anchor program: an SPL delegate on a PDA that sells the protected token only into
SOL/USDC, to the owner's wallet. SPEC: §6 (651–779), invariants I1–I10 (726–739).

## Public API

Program ID: `ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac` (`declare_id!` and `Anchor.toml`; the devnet deployment, no mainnet one). IDL for the server:
`programs/scry-guard/idl/scry_guard.json` (a copy of `target/idl/scry_guard.json` after `anchor build`; the test
`committed_idl_matches_the_fresh_build` fails if the copy is stale; to update: `cp target/idl/scry_guard.json idl/`).

PDAs: `Config ["config"]`, `Guard ["guard", owner, mint]`. `Config` and `Guard` accounts: SPEC §6.2; the program derives the `Guard` fields `dex`
and `base_is_a` from the pool. Flags: W = writable, S = signer.

### Instructions

| Instruction | Arguments | Accounts in order |
|---|---|---|
| `init_config` | `ConfigParams {keepers[2], paused, allowed_quote_mints[2], exec_fee_bps, treasury}` | admin (W,S), config (W, PDA), program, program_data, system_program |
| `set_config` | `ConfigParams` | admin (S), config (W) |
| `arm` | `ArmParams {floor_q64: u128, stage_b_enabled, b_trigger_bps: u16, protected_amount: u64}` | owner (W,S), config, guard (W, PDA), mint, token_account (W, must be ATA(owner, mint, token_program)), quote_mint, pool, quote_vault, token_program, system_program |
| `update` | `ArmParams` | owner (S), guard (W), mint, token_account (W), token_program |
| `cancel` | - | owner (W,S), guard (W), token_account (W, no type check; address = `guard.token_account`), token_program |
| `refresh_reference` | - | owner (S), guard (W), pool, quote_vault |
| `close_stale` | - | signer (S, owner or keeper), config, guard (W), owner (W), token_account (no type check; address = `guard.token_account`) |
| `execute` | `stage: Stage {A, B}`, `min_out_b: u64` | keeper (W,S), config, guard (W), owner (W), mint, quote_mint, token_account (W), temp_in (W), temp_quote (W), pool (W), base_vault (W), quote_vault (W), base_program, quote_program, dex_program, owner_quote (W, optional), treasury_quote (W, optional), treasury, associated_token_program, system_program, then remaining_accounts |

`execute`: `temp_in` = ATA(guard, mint, base_program), `temp_quote` = ATA(guard, quote_mint, quote_program) (created by the
program at the keeper's expense and closed in the same instruction). `owner_quote` = ATA(owner, quote_mint) is needed only for a non-wSOL
quote (created idempotently), `treasury_quote` = ATA(config.treasury, quote_mint) only when `exec_fee_bps > 0`
(optional in the IDL; when not needed, the client passes the program id). `treasury` is always `config.treasury`.
`remaining_accounts` (order and writable flags are strict; the program sets flags and derived addresses itself):
- DAMM v2 (2): `pool_authority` `HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC`, `event_authority` = the DAMM PDA `["__event_authority"]`.
- PumpSwap (11): global_config, protocol_fee_recipient, its wSOL ATA (W), event_authority (PDA `["__event_authority"]` of pAMM),
  coin_creator_vault_ata (W), coin_creator_vault_authority, fee_config, fee_program `pfeeUxB6…`, pool-v2 (PDA `["pool-v2", base_mint]` of pAMM),
  account #22 of the fee program (no known derivation rule, taken from live transactions), its wSOL ATA #23 (W).
  The program checks only what it can derive (event_authority, fee_program, pool-v2); PumpSwap checks the rest.
  A remaining account equal to guard, owner, token_account, a temp account, keeper or config is rejected.

### Events

`GuardArmed {owner, mint, pool, protected_amount}`, `GuardUpdated {owner, mint, protected_amount}`,
`GuardCancelled {owner, mint}` (`close_stale` emits it too), `GuardExecuted {owner, mint, stage: u8 (0=A, 1=B), amount_in, amount_out, fee, slot}`
(`amount_out` is the owner's proceeds after the fee).

### Errors (`GuardError`, codes from 6000 in order)

NotAdmin 6000, BadFee 6001 (unused), QuoteMintNotAllowed 6002, BadDex 6003, BadPool 6004, ZeroAmount 6005, BadParams 6006,
DangerousExtension 6007, NotKeeper 6008, Paused 6009, DelegateMismatch 6010, NothingToSell 6011, SlippageExceeded 6012,
StageBNotTriggered 6013, BadAccounts 6014, MathOverflow 6015, NotStale 6016, FeeTooHigh 6017, NotAta 6018, WrongTokenProgram 6019.

### Behaviour

- `arm`: the pool must belong to PumpSwap or DAMM v2 (by the account owner), have the `Pool` discriminator, the pool's base mint = `mint`,
  the pool's quote mint = `quote_mint` from `allowed_quote_mints`, and `quote_vault` = the pool's vault; `dex` and `base_is_a` are derived from the pool.
  Mints must pass the Token-2022 extension check (permanent delegate, transfer hook, pausable, non-transferable, transfer fee > 0).
  `ConfidentialTransfer` is not rejected (open question). `approve_checked` overwrites the token account's previous delegate.
- `update`: the same threshold and Stage B checks as in `arm`; a repeated `approve_checked` for the new amount.
- `cancel`: `token_program` must be the owner of `token_account` (a closed account accepts any; else `WrongTokenProgram`). It closes the Guard (rent to the owner); `revoke` only if the current delegate is the Guard (a foreign delegate is left alone). If the owner closed the token account, it counts as stale: the revoke is skipped and the Guard is closed. A frozen account: the token program rejects revoke, so `cancel` skips it and still closes the Guard. A delegation left on a frozen account is harmless: the Guard account is gone, `execute` has no Guard to run on, and the PDA signs only inside this program (test `a_frozen_account_cancelled_and_thawed_later_cannot_be_executed`). A pause does not interfere (I8).
- `refresh_reference`: signed by the **Guard owner**, not the keeper (a deviation from SPEC 6.3): the vault balance can be inflated atomically (buy, refresh, sell back) to open Stage B, so the keeper may not raise the reference. `reference = max(reference, vault balance)`, the vault is checked against the pool.
- `close_stale`: keeper or owner; stale (SPEC 6.3) = token account closed or foreign, delegate is not the Guard, delegated amount or balance zero. A freeze does not make a Guard stale.
- Fee: `exec_fee_bps <= MAX_EXEC_FEE_BPS = 100` (1%), checked in `init_config` and `set_config` (`FeeTooHigh`).
- `arm` accepts only the owner's ATA (it can be closed and recreated at the same address), and also rejects a mint with `DefaultAccountState = Frozen` (the temp input account would be created frozen).
- The `out >= min_out` check after the swap in `execute` is defensive: the DEX enforces `min_out` itself, so it never fires with the real binaries and has no separate test.
- PumpSwap: the program checks the fee recipient's ATA = ATA(fee recipient, quote_mint).
- `execute`: SPEC §6.4. Stage A threshold: `min_out = max(1, amount*floor_q64 >> 64)`; B: `vault*10000 <= reference*(10000-b_trigger_bps)`,
  `min_out = max(min_out_b, 1)`. Proceeds = the `temp_quote` balance after the swap minus before (a donation to the temp account does not count);
  the remainder on `temp_in` (unsold tokens or a third-party donation) goes back to the owner's token account, so closing cannot be blocked.
  wSOL: `close_account(temp_quote -> owner)` (the owner receives native SOL, including the temp_quote rent that the keeper paid);
  otherwise the whole balance is transferred to the owner's ATA. The fee (`exec_fee_bps`) goes to the treasury ATA first.
  A residual delegation (if `delegated_amount` exceeded the amount sold) stays on the Guard PDA without a Guard account: harmless, the owner can `revoke`.
- CPI: DAMM v2 `swap2` (ExactIn, `swap_mode = 0`), PumpSwap `sell`; the Guard PDA signs as the DEX "user" and as the delegate.

### Compute units (LiteSVM, real DEX binaries)

`execute` CU vary because of the bump search (PDAs/ATAs with random keys). Ranges across runs: DAMM v2 wSOL 91k-154k (Stage A highest 118k over 8 LiteSVM runs, Stage B 123k, 154k seen once); DAMM v2 USDC 116k-186k (with a fee up to ~186k); PumpSwap wSOL 165k-186k. The keeper always requests `set_compute_unit_limit` 300 000 (the default 200k leaves little headroom).

### Known limits

- `ConfidentialTransfer` is not rejected: a swap with such a mint fails and the tokens stay with the owner.
- `TransferFeeConfig` with 0 bps is not rejected, although its authority can raise the fee later: then `execute` fails and the tokens stay with the owner.
- `set_config` does not change `admin` (there is no admin rotation).
- `base_is_a = true` (DAMM v2, the base is token A) has never been run through a real pool: for a devnet test pool use the verified orientation (base is token B, quote is token A).
- The mint's freeze authority can later switch `DefaultAccountState` to Frozen (checked only at `arm`) or freeze the owner's ATA: `execute` then fails while the account is frozen (creating the temporary input account or the transfer). A freeze only suspends `execute`: the Guard stays and works again after the thaw (the keeper cannot close it: `close_stale` returns `NotStale`). While frozen, the owner can `cancel` (rent returned) but cannot re-arm.
- `arm` and `refresh_reference` signed by the owner can be sandwiched between the transactions of a bundle (an inflated vault at `arm` sets an overstated Stage B reference; the only defence is the server, which assembles the transaction and checks the price).
- Errors cannot be classified by number alone: the DEX returns the same 6002/6004 through CPI as our `QuoteMintNotAllowed`/`BadPool`. Check the failed program id in the logs (`Program <id> failed`): ours or the DEX.
- Stage B reads the instantaneous vault balance, and `min_out_b` is set by the keeper: a keeper holding base tokens, in one transaction [sell the token into the pool, `execute(B, 1)`, buy back] leaves the owner about -61% against an honest Stage A. A Stage B floor set by the owner (a share of the Stage A `floor`, set at `arm`) is not implemented: it changes `ArmParams`, the IDL, the server's `arm` assembly and the `@scry/shared` contract (a decision through an ADR); a known limit for now.
- One pool of each DEX was checked on a dump; PumpSwap #22 has no derivation rule, so the account list may change.

### init_config and deployment

`init_config` is bound to the program's upgrade authority: `program_data.upgrade_authority_address == admin`, so only the upgrade authority
can call it; `config` is created once. Devnet: `guard-devnet.md`. Order: deploy, then `init_config` with the upgrade authority key
(on mainnet, Squads), then check `config.admin` and the keepers; if the upgrade authority goes to a multisig,
`set_config` stays with `config.admin`.

### Tests

`anchor test`: `programs/scry-guard/tests/src/{guard,execute,idl}.rs`. The SPEC 6.6 invariants are tests with the prefix `iN_` in `execute.rs`/`guard.rs`
(I1-I8, I10 in `execute.rs`/`guard.rs`, I9 in `guard.rs`).

## Depends on

PumpSwap `pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA`, DAMM v2 `cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG`
(CPI), SPL Token / Token-2022. Tests: LiteSVM with mainnet dumps.

## Notes for contributors

Every invariant I1–I10 has a test (AC-15).

## Build and tests

`cd programs/scry-guard && anchor test` (Anchor CLI 1.2.2): builds the `.so`, then `cargo test -p tests`
(LiteSVM 0.18.4, no validator: `skip_local_validator = true` in Anchor.toml, no wallet needed).
Crates: anchor-lang/anchor-spl 1.2.2 (solana v3), litesvm 0.18.4; tests use solana-keypair 3,
solana-signer 3, solana-message 4, solana-transaction 4, solana-account 4. The Program ID is fixed in `declare_id!` and `Anchor.toml`. The S5 spike is merged into `scry_guard` (scry-0ow.40).
