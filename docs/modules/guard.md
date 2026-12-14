# Module guard (`scry_guard`)

- Owner: artem
- Paths: `programs/scry-guard/`
- Contract for `server`: the IDL `programs/scry-guard/idl/scry_guard.json`. Its `address` (`ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac`, devnet only) is the program id the server uses.

## Purpose

The Escape Hatch program: the owner delegates a token account to a Guard PDA, and a keeper can later sell the token on PumpSwap or Meteora DAMM v2 into an allowed quote token. Proceeds, minus a fee of at most 1%, go to the owner only. The guarantees, PDAs, keeper powers, limitations and build commands are in the [program README](../../programs/scry-guard/README.md); this note adds what a server developer needs.

## Instructions and accounts

W = writable, S = signer; the order is the IDL's. `ConfigParams` = `{keepers[2], paused, allowed_quote_mints[2], exec_fee_bps, treasury}`; `ArmParams` = `{floor_q64, stage_b_enabled, b_trigger_bps, protected_amount}`.

| Instruction | Arguments | Accounts |
|---|---|---|
| `init_config` | `ConfigParams` | admin (W,S), config (W), program, program_data, system_program |
| `set_config` | `ConfigParams` | admin (S), config (W) |
| `arm` | `ArmParams` | owner (W,S), config, guard (W), mint, token_account (W, the owner's ATA), quote_mint, pool, quote_vault, token_program, system_program |
| `update` | `ArmParams` | owner (S), guard (W), mint, token_account (W), token_program |
| `cancel` | none | owner (W,S), guard (W), token_account (W), token_program |
| `refresh_reference` | none | owner (S), guard (W), pool, quote_vault |
| `close_stale` | none | signer (S, owner or keeper), config, guard (W), owner (W), token_account |
| `execute` | `stage` (A or B), `min_out_b: u64` | keeper (W,S), config, guard (W), owner (W), mint, quote_mint, token_account (W), temp_in (W), temp_quote (W), pool (W), base_vault (W), quote_vault (W), base_program, quote_program, dex_program, owner_quote (W, optional), treasury_quote (W, optional), treasury, associated_token_program, system_program, then the DEX accounts |

`execute`:

- `temp_in` = ATA(guard, mint, base_program) and `temp_quote` = ATA(guard, quote_mint, quote_program). The program creates them at the keeper's expense.
- `owner_quote` = ATA(owner, quote_mint) is required only for a non-wSOL quote.
- `treasury_quote` = ATA(config.treasury, quote_mint) is required only when the computed fee (`out * exec_fee_bps / 10000`) is above zero. A client passes it whenever `exec_fee_bps > 0`. A missing optional account is sent as the program id (`buildIx` in `apps/server/src/guard/ix.ts`).
- `treasury` is always `config.treasury`.
- The DEX accounts follow in this order and with these flags (the program sets the flags itself):
  - DAMM v2 (2): `pool_authority` `HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC`, `event_authority` (DAMM v2 PDA `["__event_authority"]`).
  - PumpSwap (11): global_config, protocol_fee_recipient, its ATA for the quote mint (W), event_authority (pAMM PDA `["__event_authority"]`), coin_creator_vault_ata (W), coin_creator_vault_authority, fee_config, fee_program `pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ`, pool-v2 (pAMM PDA `["pool-v2", base_mint]`), account #22 of the fee program (no known derivation rule, taken from live transactions), its wSOL ATA #23 (W).

Events: `GuardArmed`, `GuardUpdated`, `GuardCancelled` (`close_stale` emits it too) and `GuardExecuted {owner, mint, stage (0 = A, 1 = B), amount_in, amount_out, fee, slot}`; `amount_out` is the owner's share after the fee. Errors: `GuardError`, 20 codes, 6000-6019, texts in the IDL (`errors[].msg`).

## Invariants and tests

Tests: `programs/scry-guard/tests/src/`.

| | Invariant | Tests |
|---|---|---|
| I1 | After the fee (at most 1%), proceeds go to the owner only | `i1_proceeds_go_only_to_the_guard_owner` |
| I2 | Only `guard.mint` moves, only from `guard.token_account` | `i2_only_guard_mint_and_token_account_move` |
| I3 | A Guard executes once | `i3_a_guard_executes_once` |
| I4 | Stage A never sells below the floor | `i4_stage_a_never_sells_below_the_floor` |
| I5 | Stage B needs the on-chain reserve drop | `i5_stage_b_needs_the_reserve_condition_on_chain`, `i5_keeper_cannot_raise_the_reference_so_an_inflated_vault_never_opens_stage_b` |
| I6 | Only a configured keeper executes | `i6_only_a_configured_keeper_executes`, `i6_keeper_and_strangers_cannot_update_cancel_or_reconfigure` |
| I7 | Swapped pool, vault or program accounts are rejected | `i7_swapped_pool_vault_or_program_accounts_are_rejected`, `i7_pumpswap_extra_accounts_are_checked_where_the_guard_can_check_them` |
| I8 | A pause blocks `execute`, never `cancel` | `i8_pause_blocks_execute_but_not_cancel`, `i8_cancel_works_when_paused` |
| I9 | `arm` rejects dangerous Token-2022 extensions | `i9_arm_rejects_dangerous_token_2022_extensions`, `i9_arm_rejects_a_mint_frozen_by_default`, `i9_arm_rejects_transfer_fee_above_zero_but_not_zero`, `i9_arm_rejects_dangerous_extension_on_the_quote_mint` |
| I10 | A compromised keeper cannot redirect proceeds or sell under the Stage A floor; with Stage B enabled it can sell at any price once the reserve drop holds | `i10_a_compromised_keeper_can_neither_underprice_nor_redirect` |

Also: `a_frozen_account_cancelled_and_thawed_later_cannot_be_executed`.

## Compute units

Measured in LiteSVM with real DEX binaries; CU vary between runs (bump search for PDAs and ATAs). The server sets `set_compute_unit_limit` (the default 200k is tight).

| Case | Measured range | Server limit (`KEEPER_CU_LIMIT`) |
|---|---|---|
| DAMM v2, wSOL quote | 91k-154k | 300 000 |
| DAMM v2, USDC quote | 112k-186k | 300 000 |
| PumpSwap, wSOL quote | 163k-186k | 300 000 (the app does not build PumpSwap) |

## Behaviour notes

- `refresh_reference` is owner-signed, not keeper-signed: an inflated vault (buy, refresh, sell back) would open Stage B. It sets `reference = max(reference, vault balance)`.
- `cancel`: `token_program` must own `token_account` unless it is closed (else `WrongTokenProgram`). A closed or frozen account is not revoked; the Guard still closes.
- `execute` measures proceeds as the `temp_quote` balance change, so donations do not count. Leftover `temp_in` tokens return to the owner's token account. A delegation larger than the amount sold stays on the Guard PDA with no Guard account; the owner can `revoke` it.
- Swap calls: DAMM v2 `swap2` (ExactIn), PumpSwap `sell`. The Guard PDA signs as the DEX user and as the delegate.
- `init_config` runs once and only the program's upgrade authority can sign it (`program_data.upgrade_authority_address == admin`). That key becomes `config.admin`, the only key for `set_config`. Order: deploy, `init_config`, check `config.admin` and the keepers. Moving the upgrade authority later does not move `config.admin`. Devnet: [guard-devnet.md](guard-devnet.md).
- App callers: `arm`, `update`, `cancel` from the trade routes; `execute` from the keeper; `init_config` and `set_config` only from `apps/server/scripts/guard-admin.ts`. Nothing calls `refresh_reference` or `close_stale`.
- The app's keeper builds `execute` for DAMM v2 Guards only; a PumpSwap Guard gets `unsupported_dex` (`ix.ts`, `keeper.ts`): account #22 has no derivation rule. The program and tests support both.

## Known limitations

The README lists them. In short:

- Stage B trusts the keeper's `min_out_b` and the instantaneous vault balance, so a keeper that holds the token can sell, run `execute(B, 1)` and buy back. An owner-set Stage B floor would change `ArmParams`, the IDL, the server's `arm` and `@scry/shared`, so it needs an ADR.
- `arm` and `refresh_reference` can be sandwiched in a bundle; only the server's price check defends.
- `ConfidentialTransfer` and a 0 bps transfer fee are not rejected; a freeze can suspend `execute`.
- No admin rotation. `base_is_a = true` on DAMM v2 never ran against a real pool (use base = B).
- DEX errors share numbers with ours (6002, 6004): check the failed program id in the logs.
