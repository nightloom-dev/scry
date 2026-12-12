//! `execute` against the real mainnet DEX binaries and dumped pools (the former S5 spike tests, now
//! driving `scry_guard::execute`). Invariant tests are named `iN_...` after SPEC 6.6.
use crate::common::*;
use anchor_lang::{AccountDeserialize, AccountSerialize};
use anchor_spl::{associated_token, token, token_2022};
use scry_guard::{Guard, Stage};
use solana_signer::Signer;

fn patch(e: &mut Env, s: &Scn, f: impl FnOnce(&mut Guard)) {
    let k = e.guard_pda(&s.mint);
    let mut a = e.svm.get_account(&k).unwrap();
    let mut g = Guard::try_deserialize(&mut a.data.as_slice()).unwrap();
    f(&mut g);
    let mut buf = vec![];
    g.try_serialize(&mut buf).unwrap();
    a.data[..buf.len()].copy_from_slice(&buf);
    e.svm.set_account(k, a).unwrap();
}

fn damm() -> (Env, Scn) {
    let mut e = Env::new();
    let s = damm_scn(&mut e, SELL);
    arm_cheap(&mut e, &s, SELL);
    (e, s)
}

fn pump() -> (Env, Scn) {
    let mut e = Env::new();
    let s = pump_scn(&mut e, SELL);
    arm_cheap(&mut e, &s, SELL);
    (e, s)
}

/// DAMM pool whose quote (token A) is a fake USDC mint, so the USDC settlement path runs on the real DEX.
fn damm_usdc() -> (Env, Scn) {
    let mut e = Env::new();
    let mut s = damm_scn(&mut e, SELL);
    let vault = anchor_lang::prelude::Pubkey::new_unique();
    put(&mut e.svm, vault, token::ID, token_acc_data(&e.usdc, &pk(D_POOL_AUTH), 295_552_581_563));
    let mut a = e.svm.get_account(&s.pool).unwrap();
    a.data[168..200].copy_from_slice(e.usdc.as_ref());
    a.data[232..264].copy_from_slice(vault.as_ref());
    e.svm.set_account(s.pool, a).unwrap();
    s.quote_mint = e.usdc;
    s.quote_vault = vault;
    arm_cheap(&mut e, &s, SELL);
    (e, s)
}

fn ok(r: litesvm::types::TransactionResult) -> litesvm::types::TransactionMetadata {
    r.unwrap_or_else(|f| panic!("failed: {:?}\n{}", f.err, f.meta.logs.join("\n")))
}

/// Runs `execute` after `tamper` changed the account list; account order is the one of `Execute`.
fn run_tampered(e: &mut Env, s: &Scn, stage: Stage, tamper: impl FnOnce(&mut Vec<AMeta>)) -> litesvm::types::TransactionResult {
    let mut ix = e.execute_ix(s, stage, 1);
    tamper(&mut ix.accounts);
    let k = e.keeper.insecure_clone();
    e.send(&[ix], &k)
}
// indices into the `Execute` account list
const KEEPER: usize = 0;
const OWNER: usize = 3;
const MINT: usize = 4;
const TOKEN_ACCOUNT: usize = 6;
const TEMP_IN: usize = 7;
const POOL: usize = 9;
const BASE_VAULT: usize = 10;
const QUOTE_VAULT: usize = 11;
const BASE_PROGRAM: usize = 12;
const QUOTE_PROGRAM: usize = 13;
const DEX_PROGRAM: usize = 14;
const OWNER_QUOTE: usize = 15;
const EXTRA: usize = 20;

fn unchanged(e: &Env, s: &Scn) {
    assert_eq!(e.amount(&s.ta), SELL);
    assert_eq!(e.delegate(&s.ta).1, SELL);
    assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_some());
}

// ---- happy paths ----------------------------------------------------------------------------------------

fn damm_native_sale(stage: Stage, min_out_b: u64, drop_reference: bool) {
    let (mut e, s) = damm();
    if drop_reference {
        let vault = e.amount(&s.quote_vault);
        patch(&mut e, &s, |g| g.reference_quote_reserve = vault * 2); // the reserve fell by 50% since arming
    }
    let (owner_k, keeper_k, guard_k) = (e.owner.pubkey(), e.keeper.pubkey(), e.guard_pda(&s.mint));
    let (own_lam, guard_lam) = (e.lamports(&owner_k), e.lamports(&guard_k));
    let (va, vb) = (e.amount(&s.quote_vault), e.amount(&s.base_vault));
    let keeper_before = e.lamports(&keeper_k);
    let r = ok(e.execute(&s, stage, min_out_b));
    eprintln!("CU damm {}: {}", stage as u8, r.compute_units_consumed);
    assert!(r.logs.iter().any(|l| l.contains(&format!("Program {DAMM} success"))), "real DAMM must have run");
    assert_eq!(e.amount(&s.ta), 0);
    assert_eq!(e.delegate(&s.ta).1, 0);
    let out = va - e.amount(&s.quote_vault);
    assert!(out > 300_000_000 && out < 400_000_000, "~0.39 SOL expected, got {out}");
    assert_eq!(e.amount(&s.base_vault) - vb, SELL);
    // native SOL to the owner: proceeds + the closed wSOL account's rent + the Guard's rent
    assert_eq!(e.lamports(&owner_k) - own_lam, out + WSOL_ATA_RENT + guard_lam);
    assert!(e.svm.get_account(&guard_k).is_none(), "guard closed");
    let ata = |m, p| associated_token::get_associated_token_address_with_program_id(&guard_k, m, p);
    assert!(e.gone(&ata(&s.mint, &token_2022::ID)) && e.gone(&ata(&WSOL, &token::ID)));
    // the keeper paid the transaction fee and the rent of temp_quote (it goes to the owner with the close)
    assert_eq!(keeper_before - e.lamports(&keeper_k), WSOL_ATA_RENT + 5_000);
    assert!(r.compute_units_consumed < 200_000);
}

#[test]
fn damm_v2_execute_stage_a_sells_token2022_base_for_native_sol() {
    damm_native_sale(Stage::A, 0, false);
}

#[test]
fn damm_v2_execute_stage_b_after_a_real_reserve_drop_sells_for_native_sol() {
    damm_native_sale(Stage::B, 1, true);
}

#[test]
fn damm_v2_execute_stage_a_usdc_lands_in_the_owner_ata() {
    let (mut e, s) = damm_usdc();
    let owner_ata = associated_token::get_associated_token_address_with_program_id(&e.owner.pubkey(), &e.usdc, &token::ID);
    let va = e.amount(&s.quote_vault);
    let r = ok(e.execute(&s, Stage::A, 0));
    eprintln!("CU damm stage A usdc: {}", r.compute_units_consumed);
    let out = va - e.amount(&s.quote_vault);
    assert!(out > 300_000_000);
    assert_eq!(e.amount(&owner_ata), out);
    assert_eq!(e.amount(&s.ta), 0);
    let guard_k = e.guard_pda(&s.mint);
    let tq = associated_token::get_associated_token_address_with_program_id(&guard_k, &e.usdc, &token::ID);
    assert!(e.gone(&tq));
}

#[test]
fn damm_v2_execute_pays_the_exec_fee_to_the_treasury() {
    let (mut e, s) = damm_usdc();
    e.set_config(false, 100).unwrap(); // 1%
    let t_ata = associated_token::get_associated_token_address_with_program_id(&e.treasury, &e.usdc, &token::ID);
    let owner_ata = associated_token::get_associated_token_address_with_program_id(&e.owner.pubkey(), &e.usdc, &token::ID);
    let va = e.amount(&s.quote_vault);
    let r = ok(e.execute(&s, Stage::A, 0));
    eprintln!("CU damm stage A usdc + fee: {}", r.compute_units_consumed);
    let out = va - e.amount(&s.quote_vault);
    assert_eq!(e.amount(&t_ata), out / 100);
    assert_eq!(e.amount(&owner_ata), out - out / 100);
}

fn pump_native_sale(stage: Stage, min_out_b: u64, drop_reference: bool) {
    let (mut e, s) = pump();
    if drop_reference {
        let vault = e.amount(&s.quote_vault);
        patch(&mut e, &s, |g| g.reference_quote_reserve = vault * 2);
    }
    let (owner_k, keeper_k, guard_k) = (e.owner.pubkey(), e.keeper.pubkey(), e.guard_pda(&s.mint));
    let (own_lam, guard_lam, keeper_before) = (e.lamports(&owner_k), e.lamports(&guard_k), e.lamports(&keeper_k));
    let (vq, vb) = (e.amount(&s.quote_vault), e.amount(&s.base_vault));
    let fee_accs = [pk(P_PROTOCOL_FEE_ATA), pk(P_CREATOR_VAULT_ATA), pk(P_EXTRA_ATA)];
    let fees_before: u64 = fee_accs.iter().map(|a| e.amount(a)).sum();
    let r = ok(e.execute(&s, stage, min_out_b));
    eprintln!("CU pump {}: {}", stage as u8, r.compute_units_consumed);
    assert!(r.logs.iter().any(|l| l.contains(&format!("Program {PUMP} success"))), "real PumpSwap must have run");
    assert_eq!(e.amount(&s.ta), 0);
    let out = e.lamports(&owner_k) - own_lam - WSOL_ATA_RENT - guard_lam;
    assert!(out > 400_000_000 && out < 600_000_000, "~0.5 SOL expected, got {out}");
    let fees: u64 = fee_accs.iter().map(|a| e.amount(a)).sum::<u64>() - fees_before;
    assert!(fees > 0);
    assert_eq!(vq - e.amount(&s.quote_vault), out + fees);
    assert_eq!(e.amount(&s.base_vault) - vb, SELL);
    assert_eq!(keeper_before - e.lamports(&keeper_k), WSOL_ATA_RENT + 5_000);
    assert!(e.svm.get_account(&guard_k).is_none());
}

#[test]
fn pumpswap_execute_stage_a_sells_token2022_base_for_native_sol() {
    pump_native_sale(Stage::A, 0, false);
}

#[test]
fn pumpswap_execute_stage_b_after_a_real_reserve_drop_sells_for_native_sol() {
    pump_native_sale(Stage::B, 1, true);
}

/// The three trailing `sell` accounts (S5): #21 is the pAMM PDA `["pool-v2", base_mint]`, #23 is the wSOL ATA of #22.
#[test]
fn pumpswap_trailing_accounts_derivation() {
    let mut e = Env::new();
    let s = pump_scn(&mut e, SELL);
    assert_eq!(s.extra[8].0, pk("9DV5StyXNCgbPE4nvh11Ao9fHoMa7AzmyFNie9zHJTFo"));
    assert_eq!(
        associated_token::get_associated_token_address_with_program_id(&pk(P_EXTRA_OWNER), &WSOL, &token::ID),
        pk(P_EXTRA_ATA)
    );
}

#[test]
fn execute_sells_only_what_is_left_after_a_partial_sale_by_the_owner() {
    let (mut e, s) = damm();
    e.set_amount(&s.ta, SELL / 2); // the owner moved half away; the allowance still says SELL
    let vb = e.amount(&s.base_vault);
    ok(e.execute(&s, Stage::A, 0));
    assert_eq!(e.amount(&s.base_vault) - vb, SELL / 2);
    assert_eq!(e.amount(&s.ta), 0);
}

#[test]
fn execute_sells_only_the_protected_amount_of_a_bigger_balance() {
    let mut e = Env::new();
    let s = damm_scn(&mut e, 3 * SELL);
    arm_cheap(&mut e, &s, SELL);
    let vb = e.amount(&s.base_vault);
    ok(e.execute(&s, Stage::A, 0));
    assert_eq!(e.amount(&s.base_vault) - vb, SELL);
    assert_eq!(e.amount(&s.ta), 2 * SELL);
}

#[test]
fn a_donation_to_the_temporary_accounts_cannot_block_or_fake_execute() {
    let (mut e, s) = damm();
    let guard_k = e.guard_pda(&s.mint);
    let o = e.owner.pubkey();
    let ata = |m, p| associated_token::get_associated_token_address_with_program_id(&guard_k, m, p);
    // dust of the base token in temp_in, and wSOL in temp_quote, put there by a third party
    put(&mut e.svm, ata(&s.mint, &token_2022::ID), token_2022::ID, {
        let mut d = token_acc_data(&s.mint, &guard_k, 7);
        d.resize(170, 0);
        d[165] = 2; // AccountType::Account
        d[166..170].copy_from_slice(&[7, 0, 0, 0]); // ImmutableOwner TLV header (type 7, len 0)
        d
    });
    // a native (wSOL) account: amount = lamports - rent reserve
    let mut d = token_acc_data(&WSOL, &guard_k, 123_456_789);
    d[109] = 1;
    d[113..121].copy_from_slice(&WSOL_ATA_RENT.to_le_bytes());
    let a = Account { lamports: WSOL_ATA_RENT + 123_456_789, data: d, owner: token::ID, executable: false, rent_epoch: 0 };
    e.svm.set_account(ata(&WSOL, &token::ID), a).unwrap();
    let (own_lam, guard_lam) = (e.lamports(&o), e.lamports(&guard_k));
    let (va, tokens_before) = (e.amount(&s.quote_vault), e.amount(&s.ta));
    ok(e.execute(&s, Stage::A, 0));
    let out = va - e.amount(&s.quote_vault);
    assert_eq!(e.amount(&s.ta), 7, "the dust went back to the owner's account");
    assert_eq!(tokens_before, SELL);
    // the donated wSOL is the owner's too, and it did not count toward `out`
    assert!(e.lamports(&o) - own_lam >= out + 123_456_789 + guard_lam);
}

// ---- failures that must leave everything untouched --------------------------------------------------------

#[test]
fn execute_fails_when_the_delegate_is_no_longer_the_guard() {
    let (mut e, s) = damm();
    e.approve_to(&s, &anchor_lang::prelude::Pubkey::new_unique(), SELL);
    rejected(e.execute(&s, Stage::A, 0), "DelegateMismatch");
    assert_eq!(e.amount(&s.ta), SELL);
}

#[test]
fn execute_fails_after_cancel() {
    let (mut e, s) = damm();
    e.cancel(&s).unwrap();
    rejected(e.execute(&s, Stage::A, 0), "AccountNotInitialized");
    assert_eq!(e.amount(&s.ta), SELL);
}

#[test]
fn execute_fails_with_nothing_to_sell() {
    let (mut e, s) = damm();
    e.set_amount(&s.ta, 0);
    rejected(e.execute(&s, Stage::A, 0), "NothingToSell");
}

// ---- invariants I1-I10 (SPEC 6.6) -------------------------------------------------------------------------

#[test]
fn i1_proceeds_go_only_to_the_guard_owner() {
    // wSOL: the destination of the close is the `owner` account, which must be guard.owner
    let (mut e, s) = damm();
    let thief = stranger(&mut e).pubkey();
    let r = run_tampered(&mut e, &s, Stage::A, |m| m[OWNER].pubkey = thief);
    rejected(r, "ConstraintHasOne");
    unchanged(&e, &s);
    // USDC: the ATA must be the one derived from guard.owner
    let (mut e, s) = damm_usdc();
    let thief_ata = anchor_lang::prelude::Pubkey::new_unique();
    put(&mut e.svm, thief_ata, token::ID, token_acc_data(&e.usdc, &thief, 0));
    let r = run_tampered(&mut e, &s, Stage::A, |m| m[OWNER_QUOTE].pubkey = thief_ata);
    rejected(r, "BadAccounts");
    unchanged(&e, &s);
    assert_eq!(e.amount(&thief_ata), 0);
}

#[test]
fn i2_only_guard_mint_and_token_account_move() {
    let (mut e, s) = damm();
    // another token account of the same owner and mint, also delegated to the guard
    let other = anchor_lang::prelude::Pubkey::new_unique();
    let o = e.owner.pubkey();
    put(&mut e.svm, other, token_2022::ID, token_acc_data(&s.mint, &o, SELL));
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[TOKEN_ACCOUNT].pubkey = other), "ConstraintHasOne");
    assert_eq!(e.amount(&other), SELL);
    // another mint
    let (m2, _) = e.token(token_2022::ID, &[], 5);
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[MINT].pubkey = m2), "ConstraintHasOne");
    // the temporary input account of some other mint
    let guard_k = e.guard_pda(&s.mint);
    let wrong = associated_token::get_associated_token_address_with_program_id(&guard_k, &m2, &token_2022::ID);
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[TEMP_IN].pubkey = wrong), "BadAccounts");
    unchanged(&e, &s);
}

#[test]
fn i3_a_guard_executes_once() {
    let (mut e, s) = damm();
    ok(e.execute(&s, Stage::A, 0));
    assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_none());
    let owner_lam = e.lamports(&e.owner.pubkey());
    rejected(e.execute(&s, Stage::A, 0), "AccountNotInitialized");
    assert_eq!(e.lamports(&e.owner.pubkey()), owner_lam);
}

#[test]
fn i4_stage_a_never_sells_below_the_floor() {
    let (mut e, s) = damm();
    let owner = e.owner.insecure_clone();
    // floor 1e-3 quote atoms per base atom is above the dumped price (about 3.9e-4)
    let high = scry_guard::ArmParams { floor_q64: (1u128 << 64) / 1_000, stage_b_enabled: true, b_trigger_bps: 3000, protected_amount: SELL };
    e.update_as(&owner, &s, high).unwrap();
    // the keeper's min_out_b is irrelevant in stage A: asking for 1 changes nothing
    let r = e.execute(&s, Stage::A, 1);
    let f = r.expect_err("price is below the floor");
    assert!(f.meta.logs.iter().any(|l| l.contains(&format!("Program {DAMM} invoke"))), "DAMM reached with the floor as min_out");
    // our own BadPool/QuoteMintNotAllowed are 6004/6002 too: the failing program id tells them apart
    assert_eq!(format!("{:?}", f.err), "InstructionError(0, Custom(6002))", "DAMM ExceededSlippage");
    assert!(f.meta.logs.iter().any(|l| l.contains(&format!("Program {DAMM} failed"))), "the DEX failed, not scry_guard");
    unchanged(&e, &s);
    // PumpSwap: same
    let (mut e, s) = pump();
    let owner = e.owner.insecure_clone();
    let high = scry_guard::ArmParams { floor_q64: (1u128 << 64) / 100, stage_b_enabled: true, b_trigger_bps: 3000, protected_amount: SELL };
    e.update_as(&owner, &s, high).unwrap();
    let f = e.execute(&s, Stage::A, 1).expect_err("price is below the floor");
    assert_eq!(format!("{:?}", f.err), "InstructionError(0, Custom(6004))", "PumpSwap slippage");
    assert!(f.meta.logs.iter().any(|l| l.contains(&format!("Program {PUMP} failed"))), "the DEX failed, not scry_guard");
    unchanged(&e, &s);
}

#[test]
fn i5_stage_b_needs_the_reserve_condition_on_chain() {
    let (mut e, s) = damm();
    // reserve equals the reference: no drop
    rejected(e.execute(&s, Stage::B, 1), "StageBNotTriggered");
    // a 29% drop with a 30% trigger: still no
    let vault = e.amount(&s.quote_vault);
    patch(&mut e, &s, |g| g.reference_quote_reserve = vault * 100 / 71);
    rejected(e.execute(&s, Stage::B, 1), "StageBNotTriggered");
    // a 31% drop: yes
    patch(&mut e, &s, |g| g.reference_quote_reserve = vault * 100 / 69 + 1);
    ok(e.execute(&s, Stage::B, 1));
    // stage B switched off: never, even with a total collapse
    let (mut e, s) = damm();
    let owner = e.owner.insecure_clone();
    let off = scry_guard::ArmParams { stage_b_enabled: false, b_trigger_bps: 0, ..Env::params() };
    let off = scry_guard::ArmParams { floor_q64: (1u128 << 64) / 10_000, protected_amount: SELL, ..off };
    e.update_as(&owner, &s, off).unwrap();
    patch(&mut e, &s, |g| g.reference_quote_reserve = u64::MAX);
    rejected(e.execute(&s, Stage::B, 1), "StageBNotTriggered");
}

#[test]
fn i5_keeper_cannot_raise_the_reference_so_an_inflated_vault_never_opens_stage_b() {
    // The attack seen in review: inflate the quote vault (a buy), refresh the reference, sell back, execute B.
    // Here the inflation is set directly; `refresh_reference` is owner-only, so the reference stays put.
    let (mut e, s) = damm();
    let keeper = e.keeper.insecure_clone();
    let real = e.amount(&s.quote_vault);
    let before = read_guard(&e, &s).reference_quote_reserve;
    e.set_amount(&s.quote_vault, real * 145 / 100);
    rejected(e.refresh_as(&keeper, &s), "ConstraintSeeds");
    e.set_amount(&s.quote_vault, real); // sold back
    assert_eq!(read_guard(&e, &s).reference_quote_reserve, before);
    rejected(e.execute(&s, Stage::B, 1), "StageBNotTriggered");
    unchanged(&e, &s);
}

#[test]
fn i6_only_a_configured_keeper_executes() {
    let (mut e, s) = damm();
    let who = stranger(&mut e);
    let mut ix = e.execute_ix(&s, Stage::A, 0);
    ix.accounts[KEEPER].pubkey = who.pubkey();
    rejected(e.send(&[ix], &who), "NotKeeper");
    // the owner is not a keeper either
    let mut ix = e.execute_ix(&s, Stage::A, 0);
    let o = e.owner.insecure_clone();
    ix.accounts[KEEPER].pubkey = o.pubkey();
    rejected(e.send(&[ix], &o), "NotKeeper");
    unchanged(&e, &s);
}

#[test]
fn i7_swapped_pool_vault_or_program_accounts_are_rejected() {
    let (mut e, s) = damm();
    let fake = anchor_lang::prelude::Pubkey::new_unique();
    put(&mut e.svm, fake, token_2022::ID, token_acc_data(&s.mint, &fake, 1));
    let fake_q = anchor_lang::prelude::Pubkey::new_unique();
    put(&mut e.svm, fake_q, token::ID, token_acc_data(&WSOL, &fake, 1));
    // another pool account
    let other = e.synthetic(token::ID, &[]);
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[POOL].pubkey = other.pool), "ConstraintHasOne");
    // vaults that are not the pool's
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[BASE_VAULT].pubkey = fake), "BadPool");
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[QUOTE_VAULT].pubkey = fake_q), "BadPool");
    // the vaults the wrong way round
    rejected(
        run_tampered(&mut e, &s, Stage::A, |m| {
            m[BASE_VAULT].pubkey = s.quote_vault;
            m[QUOTE_VAULT].pubkey = s.base_vault;
        }),
        "BadPool",
    );
    // a different program that would receive the guard's signature
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[DEX_PROGRAM].pubkey = PUMP), "BadDex");
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[DEX_PROGRAM].pubkey = anchor_lang::system_program::ID), "BadDex");
    // a token program that is not the mint's
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[BASE_PROGRAM].pubkey = token::ID), "BadAccounts");
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[QUOTE_PROGRAM].pubkey = token_2022::ID), "BadAccounts");
    // DAMM extras: wrong pool authority; a sensitive account smuggled in as an extra
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[EXTRA].pubkey = fake), "BadAccounts");
    let ta = s.ta;
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[EXTRA + 1].pubkey = ta), "BadAccounts");
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m.truncate(EXTRA + 1)), "BadAccounts");
    unchanged(&e, &s);
}

#[test]
fn i7_pumpswap_extra_accounts_are_checked_where_the_guard_can_check_them() {
    let (mut e, s) = pump();
    let other = anchor_lang::prelude::Pubkey::new_unique();
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m.truncate(EXTRA + 9)), "BadAccounts"); // the IDL's 21 accounts
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[EXTRA + 3].pubkey = other), "BadAccounts"); // event authority
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[EXTRA + 7].pubkey = other), "BadAccounts"); // fee program
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[EXTRA + 8].pubkey = other), "BadAccounts"); // pool-v2
    // the fee recipient's token account must be the ATA of the fee recipient
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[EXTRA + 2].pubkey = pk(P_CREATOR_VAULT_ATA)), "BadAccounts");
    let owner_k = e.owner.pubkey();
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[EXTRA + 10].pubkey = owner_k), "BadAccounts");
    unchanged(&e, &s);
}

#[test]
fn i8_pause_blocks_execute_but_not_cancel() {
    let (mut e, s) = damm();
    e.set_config(true, 0).unwrap();
    rejected(e.execute(&s, Stage::A, 0), "Paused");
    unchanged(&e, &s);
    e.cancel(&s).unwrap();
    assert_eq!(e.delegate(&s.ta), (None, 0));
    assert_eq!(e.amount(&s.ta), SELL);
}

#[test]
fn i10_a_compromised_keeper_can_neither_underprice_nor_redirect() {
    let (mut e, s) = damm();
    let (thief, owner_k) = (stranger(&mut e).pubkey(), e.owner.pubkey());
    // (a) stage A with a tiny min_out_b: the floor still decides
    let owner = e.owner.insecure_clone();
    let high = scry_guard::ArmParams { floor_q64: (1u128 << 64) / 1_000, stage_b_enabled: true, b_trigger_bps: 3000, protected_amount: SELL };
    e.update_as(&owner, &s, high).unwrap();
    let f = e.execute(&s, Stage::A, 1).expect_err("floor not met");
    assert_eq!(format!("{:?}", f.err), "InstructionError(0, Custom(6002))");
    assert!(f.meta.logs.iter().any(|l| l.contains(&format!("Program {DAMM} failed"))), "the DEX failed, not scry_guard");
    // (a2) the keeper inflates the vault and tries to raise the reference: refused
    let keeper = e.keeper.insecure_clone();
    let real = e.amount(&s.quote_vault);
    e.set_amount(&s.quote_vault, real * 2);
    rejected(e.refresh_as(&keeper, &s), "ConstraintSeeds");
    e.set_amount(&s.quote_vault, real);
    // (b) stage B with the condition unmet
    rejected(e.execute(&s, Stage::B, 1), "StageBNotTriggered");
    // (c) every attempt to point the money elsewhere
    rejected(run_tampered(&mut e, &s, Stage::A, |m| m[OWNER].pubkey = thief), "ConstraintHasOne");
    // (d) the keeper cannot sell more than the protected amount: the balance beyond it is untouched
    let low = scry_guard::ArmParams { floor_q64: (1u128 << 64) / 10_000, stage_b_enabled: true, b_trigger_bps: 3000, protected_amount: SELL / 2 };
    e.update_as(&owner, &s, low).unwrap();
    let own_lam = e.lamports(&owner_k);
    ok(e.execute(&s, Stage::A, 0));
    assert_eq!(e.amount(&s.ta), SELL - SELL / 2);
    assert!(e.lamports(&owner_k) > own_lam, "the money still reached the owner");
    assert_eq!(e.lamports(&thief), 1_000_000_000);
}

#[test]
fn a_frozen_account_cancelled_and_thawed_later_cannot_be_executed() {
    let (mut e, s) = damm();
    e.freeze(&s.ta, true);
    e.cancel(&s).unwrap();
    let guard_k = e.guard_pda(&s.mint);
    assert_eq!(e.delegate(&s.ta).0, Some(guard_k), "the delegation stays on the frozen account");
    e.freeze(&s.ta, false);
    // the Guard account is closed: `execute` has no state to run on, the delegate cannot be used
    rejected(e.execute(&s, Stage::A, 0), "AccountNotInitialized");
    assert_eq!(e.amount(&s.ta), SELL);
}

#[test]
fn a_freeze_only_pauses_execute_the_guard_works_again_after_the_thaw() {
    let (mut e, s) = damm();
    let keeper = e.keeper.insecure_clone();
    e.freeze(&s.ta, true);
    rejected(e.close_stale_as(&keeper, &s), "NotStale");
    assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_some());
    e.freeze(&s.ta, false);
    ok(e.execute(&s, Stage::A, 0));
    assert_eq!(e.amount(&s.ta), 0);
}
