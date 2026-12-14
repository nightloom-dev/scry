# scry_guard

An Anchor program that sells a protected token on PumpSwap or Meteora DAMM v2 for a quote token on the admin's allow list (designed for SOL and USDC), and pays the proceeds, minus a fee of at most 1% to the treasury, to the owner's wallet only.

The owner arms a Guard for one token. Arming makes the Guard PDA an SPL delegate of the owner's token account for the protected amount. A keeper later calls `execute`. The program moves the tokens into temporary accounts, swaps them on a DEX, pays the owner, closes the temporary accounts and closes the Guard in the same instruction. The Guard PDA signs only inside `execute`, so the delegated tokens leave the owner's account only through this sale; unsold tokens go back to the owner's account.

## What the program guarantees

| Invariant | Guarantee | Tests |
|---|---|---|
| I1 | After the fee (at most 1%, to `config.treasury`), the proceeds go to `guard.owner` only: a wSOL account closes into the owner, and any other quote token goes to the owner's ATA, which the program derives from `guard.owner`. | `i1_proceeds_go_only_to_the_guard_owner` |
| I2 | Only `guard.mint` moves, and only out of `guard.token_account`. | `i2_only_guard_mint_and_token_account_move` |
| I3 | A Guard executes once. It is closed in the same instruction, so a second call fails. | `i3_a_guard_executes_once` |
| I4 | Stage A never sells below the floor. | `i4_stage_a_never_sells_below_the_floor` |
| I5 | Stage B runs only when the pool's quote reserve has fallen by at least `b_trigger_bps` against the reference, checked on chain. The keeper cannot raise the reference. | `i5_stage_b_needs_the_reserve_condition_on_chain`, `i5_keeper_cannot_raise_the_reference_so_an_inflated_vault_never_opens_stage_b` |
| I6 | Only a configured keeper executes. The keeper cannot change the floor, the Stage B settings or the amount; only the owner can, with `update`. Nobody can change a Guard's owner, mint or pool. | `i6_only_a_configured_keeper_executes`, `i6_keeper_and_strangers_cannot_update_cancel_or_reconfigure` |
| I7 | The pool, vaults, mints, token programs and DEX program are checked against the Guard and the pool's own state, and a swapped one is rejected. Of the DEX's remaining accounts the program checks the ones it can derive; the DEX checks the rest. | `i7_swapped_pool_vault_or_program_accounts_are_rejected`, `i7_pumpswap_extra_accounts_are_checked_where_the_guard_can_check_them` |
| I8 | A pause blocks `execute` but never `cancel`. | `i8_pause_blocks_execute_but_not_cancel`, `i8_cancel_works_when_paused` |
| I9 | `arm` rejects Token-2022 mints with dangerous extensions. | `i9_arm_rejects_dangerous_token_2022_extensions`, `i9_arm_rejects_a_mint_frozen_by_default`, `i9_arm_rejects_transfer_fee_above_zero_but_not_zero`, `i9_arm_rejects_dangerous_extension_on_the_quote_mint` |
| I10 | A compromised keeper key cannot redirect the money or sell more than the protected amount, and in Stage A cannot sell under the floor. With Stage B enabled it can sell at any price once the on-chain reserve condition holds, and a keeper that holds the token can create that condition itself (see Known limitations). The admin replaces keepers with `set_config`. | `i10_a_compromised_keeper_can_neither_underprice_nor_redirect` |

Tests live in `tests/src/execute.rs` and `tests/src/guard.rs`.

## Deployment

| | |
|---|---|
| Program id | `ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac` |
| Cluster | devnet only. There is no mainnet deployment. |
| Explorer | https://explorer.solana.com/address/ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac?cluster=devnet |

The devnet deployment was built from commit `752af1a`. Later commits change comments, documentation and error texts only; the program logic is unchanged.

`init_config` is bound to the program's upgrade authority. Only that key can create the Config and become its admin.

## Accounts

| PDA | Seeds | Holds |
|---|---|---|
| `Config` | `["config"]` | admin, two keepers, pause flag, two allowed quote mints, execution fee in bps, treasury |
| `Guard` | `["guard", owner, mint]` | the owner's terms for one token: pool, DEX, floor, Stage B settings, protected amount, reference reserve |

The program reads the DEX and the pool orientation (`base_is_a`) from the pool account at `arm`. The caller does not supply them.

## Instructions

| Instruction | Signer | Key accounts | Effect |
|---|---|---|---|
| `init_config` | upgrade authority (becomes admin) | `config`, `program_data` | Creates the Config once. |
| `set_config` | admin | `config` | Replaces keepers, pause flag, allowed quote mints, fee and treasury. The admin cannot be changed. |
| `arm` | owner | `guard`, `mint`, owner's ATA, `quote_mint`, `pool`, `quote_vault` | Validates the pool and the mints, creates the Guard, delegates the protected amount to the Guard PDA. |
| `update` | owner | `guard`, owner's token account | Changes the floor, Stage B settings and amount, and delegates the new amount. |
| `cancel` | owner | `guard`, token account | Revokes the delegation if it is still the Guard's and the account is not frozen, closes the Guard, returns the rent. Works while paused. |
| `refresh_reference` | owner | `guard`, `pool`, `quote_vault` | Raises the Stage B reference to the current quote reserve if that is higher. No app calls it yet. |
| `close_stale` | owner or keeper | `config`, `guard`, token account | Closes a Guard that can no longer execute (token account closed or foreign, delegate not the Guard, or nothing delegated or held). No app calls it yet. |
| `execute` | keeper | `guard`, `owner`, token account, temporary accounts, `pool`, vaults, DEX program, `treasury` | Sells, pays the owner and the treasury fee, closes the temporary accounts and the Guard. |

`execute` creates two temporary token accounts owned by the Guard PDA (the base token and the quote token). The keeper pays their rent and gets it back, except that a wSOL quote account closes into the owner, so the owner receives the native SOL and the rent. The keeper also pays, without refund, the rent of the owner's quote ATA and the treasury ATA if they do not exist yet. The DEX-specific accounts follow as remaining accounts:

- DAMM v2 takes 2: the pool authority and the event authority.
- PumpSwap takes 11: the global config, the fee recipient and its ATA for the quote mint, the event authority, the creator vault ATA and authority, the fee config, the fee program, the `pool-v2` PDA, and one more fee-program account with its token account.

The program sets the signer and writable flags of the DEX call itself and checks every remaining account it can derive (DAMM v2: both; PumpSwap: the fee recipient's ATA, the event authority, the fee program and `pool-v2`). PumpSwap checks the rest. Any remaining account equal to the guard, owner, token account, a temporary account, the keeper or the config is rejected.

## Stage A and Stage B

| | Stage A | Stage B |
|---|---|---|
| Trigger | Any time, by a configured keeper, while the Config is not paused. | Needs `stage_b_enabled` and `quote_vault * 10000 <= reference * (10000 - b_trigger_bps)`. |
| Minimum output | `floor_q64 * amount >> 64`, at least 1. | `min_out_b` from the keeper, at least 1. |

`floor_q64` is the floor as a Q64.64 number: quote atoms per base atom, times 2^64.

The reference is the quote reserve at `arm`. `refresh_reference` only raises it, and only the owner can call it.

The fee is `exec_fee_bps` of the proceeds, paid to the treasury. It is capped at 1% (`MAX_EXEC_FEE_BPS = 100`) in `init_config` and `set_config`.

What the keeper can do: choose when to execute and which stage to run, set the minimum output in Stage B, and pay the transaction fee and the rent.

What the keeper cannot do:

- Move the tokens anywhere but through the sale on the Guard's pool. Unsold tokens go back to the owner's account; the proceeds, minus the fee, go to the owner.
- Sell under the floor in Stage A. The DEX enforces the minimum output, and the program measures the real output.
- Run Stage B unless the Guard enables it and the reserve drop holds on chain. A keeper that holds the token can cause that drop itself (see Known limitations).
- Change the fee or where it goes: the fee is the Config's `exec_fee_bps` at execution time (at most 1%), paid to the ATA of `config.treasury`; both are set by the admin.

In Stage B the program trusts the keeper's `min_out_b`. See the limitations below.

## DEXes and token extensions

Supported pools: PumpSwap (`pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA`) and Meteora DAMM v2 (`cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG`). `arm` accepts a pool only if its account is owned by one of these programs and carries the `Pool` discriminator. The pool's base mint must equal the Guard's mint, and its quote mint must be one of the allowed quote mints.

`arm` rejects a Token-2022 base or quote mint that has any of these extensions:

- permanent delegate
- transfer hook
- pausable
- non-transferable
- `DefaultAccountState` set to frozen
- a transfer fee above zero

Only the owner's associated token account can be armed. A closed ATA can be recreated at the same address.

## Known limitations

- Stage B reads the instantaneous vault balance and trusts the keeper's `min_out_b`. A keeper that holds the token can sell it into the pool, run `execute(B, 1)` and buy back. The owner can then receive far less than in an honest Stage A sale; how much depends on the pool depth and the keeper's capital. A floor for Stage B set by the owner is not implemented.
- `arm` and `refresh_reference` can be sandwiched inside a bundle. An inflated vault at `arm` sets an overstated Stage B reference. The only defence is the server, which assembles the transaction and checks the price.
- `ConfidentialTransfer` is not rejected. A swap with such a mint fails and the tokens stay with the owner.
- A `TransferFeeConfig` with 0 bps is accepted. Its authority can raise the fee later, and `execute` then fails and leaves the tokens with the owner.
- The mint's freeze authority can freeze the owner's account, or switch `DefaultAccountState` to frozen after `arm`. `execute` then fails until the thaw. The Guard stays and works again afterwards. The owner can `cancel` while frozen but cannot re-arm.
- `set_config` does not change the admin. There is no admin rotation.
- `base_is_a = true` on DAMM v2 (the base token is token A) has not been run against a real pool. The verified orientation is base = token B.
- One pool of each DEX was checked against a mainnet dump. PumpSwap passes one account that has no known derivation rule, so its account list may change.
- The program is upgradeable. At initialisation `init_config` makes the upgrade authority the Config admin. The upgrade authority can replace the code and can later be moved to another key; `config.admin` cannot be changed.
- The app's keeper builds `execute` for Meteora DAMM v2 Guards only; a PumpSwap Guard is not executed by the app (`apps/server/src/guard/ix.ts`, `apps/server/src/keeper/keeper.ts`: `unsupported_dex`). The program supports both, and the tests cover both.
- `arm` replaces any existing delegate of the owner's token account.
- DEX errors reach the caller through the CPI with the same numbers as ours (6002, 6004). Check which program failed in the logs.

## Errors

`GuardError` codes run from 6000 in the order of the enum. The texts are in the IDL (`errors[].msg`). `BadFee` (6001) is unused; it stays so the numbers stay stable.

## Build and test

```
anchor build
cargo test -p tests
```

The tests run in LiteSVM, in process. No validator and no wallet are needed. They include `committed_idl_matches_the_fresh_build`, which fails when `idl/scry_guard.json` differs from the IDL that `anchor build` produces. `anchor build` prints a program-id mismatch warning: ignore it and never run `anchor keys sync`; the id is fixed in `declare_id!` and `Anchor.toml`. To refresh the IDL:

```
cp target/idl/scry_guard.json idl/
```

## Fixtures

- `tests/fixtures/damm_v2.so`, `pump_swap.so` and `pump_fee.so` are the executable binaries of Meteora DAMM v2, PumpSwap and PumpSwap's fee program (which PumpSwap `sell` calls), dumped from mainnet.
- `tests/fixtures/s5/*.bin` are mainnet account dumps: the two pools, their vaults and mints, the PumpSwap global config, fee config and fee token accounts, the wSOL mint and the clock sysvar. `manifest.txt` lists each account's address, owner program, lamports and executable flag.

The tests load these into LiteSVM, so `execute` runs against the real DEX binaries and real pool state.
