//! config / arm / update / cancel / refresh_reference / close_stale on LiteSVM. Pools here have the real
//! layout but synthetic content; swaps against real DEX binaries are in `execute.rs`.
use crate::common::*;
use anchor_spl::{token, token_2022};
use scry_guard::{ArmParams, ID};
use solana_signer::Signer;

fn armed() -> (Env, Scn) {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let s = e.synthetic(token::ID, &[]);
    e.arm(&s).unwrap();
    (e, s)
}

#[test]
fn init_config_stores_admin() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let d = e.svm.get_account(&e.config).unwrap().data;
    assert_eq!(&d[8..40], e.admin.pubkey().as_ref());
}

#[test]
fn init_config_rejects_everyone_but_the_upgrade_authority() {
    let mut e = Env::new();
    let who = stranger(&mut e);
    let p = e.cfg(false);
    rejected(e.init_config_as(&who, p), "NotAdmin");
    assert!(e.svm.get_account(&e.config).is_none());
}

#[test]
fn init_config_works_once() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    rejected(e.init_config(true), "already in use");
}

#[test]
fn set_config_rejects_non_admin() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let other = stranger(&mut e);
    let p = e.cfg(true);
    rejected(e.set_config_as(&other, p), "NotAdmin");
    e.set_config(true, 0).unwrap();
    assert_eq!(e.svm.get_account(&e.config).unwrap().data[8 + 32 + 64], 1); // paused
}

#[test]
fn arm_creates_guard_and_delegates() {
    let (e, s) = armed();
    let g = read_guard(&e, &s);
    assert_eq!((g.owner, g.mint, g.token_account), (e.owner.pubkey(), s.mint, s.ta));
    assert_eq!((g.pool, g.dex, g.quote_mint, g.base_is_a), (s.pool, 2, WSOL, false));
    assert_eq!((g.reference_quote_reserve, g.protected_amount, g.floor_q64), (5_000, 1_000, 1 << 64));
    assert_eq!(e.delegate(&s.ta), (Some(e.guard_pda(&s.mint)), 1_000));
}

#[test]
fn arm_derives_dex_and_orientation_from_the_pool() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    // PumpSwap layout
    let (mint, ta) = e.token(token_2022::ID, &[], 10_000);
    let s = e.synthetic_for(mint, ta, token_2022::ID, PUMP, WSOL);
    e.arm(&s).unwrap();
    assert_eq!(read_guard(&e, &s).dex, 1);
    // DAMM v2 with the base as token A (the quote must be token B)
    let (mint, ta) = e.token(token::ID, &[], 10_000);
    let s = e.synthetic_for(mint, ta, token::ID, DAMM, WSOL);
    let mut a = e.svm.get_account(&s.pool).unwrap();
    let (qm, bm) = (a.data[168..200].to_vec(), a.data[200..232].to_vec());
    let (qv, bv) = (a.data[232..264].to_vec(), a.data[264..296].to_vec());
    a.data[168..200].copy_from_slice(&bm);
    a.data[200..232].copy_from_slice(&qm);
    a.data[232..264].copy_from_slice(&bv);
    a.data[264..296].copy_from_slice(&qv);
    e.svm.set_account(s.pool, a).unwrap();
    e.arm(&s).unwrap();
    let g = read_guard(&e, &s);
    assert_eq!((g.dex, g.base_is_a), (2, true));
}

#[test]
fn arm_works_with_token_2022() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let s = e.synthetic(token_2022::ID, &[]);
    e.arm(&s).unwrap();
    assert_eq!(e.delegate(&s.ta), (Some(e.guard_pda(&s.mint)), 1_000));
}

#[test]
fn arm_rejects_quote_mint_not_allowed() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = e.token(token::ID, &[], 10_000);
    let other = anchor_lang::prelude::Pubkey::new_unique();
    let s = e.synthetic_for(mint, ta, token::ID, DAMM, other);
    rejected(e.arm(&s), "QuoteMintNotAllowed");
    assert!(e.svm.get_account(&e.guard_pda(&mint)).is_none());
}

#[test]
fn arm_rejects_pool_of_unknown_program() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let s = e.synthetic(token::ID, &[]);
    let mut a = e.svm.get_account(&s.pool).unwrap();
    a.owner = anchor_lang::prelude::Pubkey::new_unique();
    e.svm.set_account(s.pool, a).unwrap();
    rejected(e.arm(&s), "BadPool");
}

#[test]
fn arm_rejects_pool_with_wrong_discriminator() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let s = e.synthetic(token::ID, &[]);
    let mut a = e.svm.get_account(&s.pool).unwrap();
    a.data[0] ^= 1;
    e.svm.set_account(s.pool, a).unwrap();
    rejected(e.arm(&s), "BadPool");
}

#[test]
fn arm_rejects_pool_of_another_base_mint() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let a = e.synthetic(token::ID, &[]);
    let b = e.synthetic(token::ID, &[]);
    // `b`'s token account and mint, `a`'s pool
    let s = Scn { pool: a.pool, base_vault: a.base_vault, quote_vault: a.quote_vault, ..b };
    rejected(e.arm(&s), "BadPool");
}

#[test]
fn arm_rejects_quote_vault_that_is_not_the_pools() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let s = e.synthetic(token::ID, &[]);
    let fake = anchor_lang::prelude::Pubkey::new_unique();
    put(&mut e.svm, fake, token::ID, token_acc_data(&WSOL, &s.pool, 99_999));
    rejected(e.arm_with(&s, fake, Env::params()), "BadPool");
    // and one of another mint
    let usdc_vault = anchor_lang::prelude::Pubkey::new_unique();
    put(&mut e.svm, usdc_vault, token::ID, token_acc_data(&e.usdc, &s.pool, 1));
    rejected(e.arm_with(&s, usdc_vault, Env::params()), "BadPool");
}

#[test]
fn i9_arm_rejects_dangerous_token_2022_extensions() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    // (type, payload len): PermanentDelegate=12, TransferHook=14, NonTransferable=9, Pausable=26
    for (ty, len) in [(12u16, 32usize), (14, 64), (9, 0), (26, 33)] {
        let mut ext = ty.to_le_bytes().to_vec();
        ext.extend_from_slice(&(len as u16).to_le_bytes());
        ext.extend(vec![0u8; len]);
        let s = e.synthetic(token_2022::ID, &ext);
        rejected(e.arm(&s), "DangerousExtension");
    }
}

fn fee_ext(older_bps: u16, newer_bps: u16) -> Vec<u8> {
    let mut v = 1u16.to_le_bytes().to_vec(); // TransferFeeConfig
    v.extend_from_slice(&108u16.to_le_bytes());
    let mut d = vec![0u8; 108];
    d[88..90].copy_from_slice(&older_bps.to_le_bytes());
    d[106..108].copy_from_slice(&newer_bps.to_le_bytes());
    v.extend(d);
    v
}

#[test]
fn i9_arm_rejects_a_mint_frozen_by_default() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    // DefaultAccountState = 6, 1 byte: 2 = Frozen, 1 = Initialized
    let s = e.synthetic(token_2022::ID, &[6, 0, 1, 0, 2]);
    rejected(e.arm(&s), "DangerousExtension");
    let s = e.synthetic(token_2022::ID, &[6, 0, 1, 0, 1]);
    e.arm(&s).unwrap();
}

#[test]
fn i9_arm_rejects_transfer_fee_above_zero_but_not_zero() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    for (older, newer) in [(0, 100), (100, 0), (100, 100)] {
        let s = e.synthetic(token_2022::ID, &fee_ext(older, newer));
        rejected(e.arm(&s), "DangerousExtension");
    }
    let s = e.synthetic(token_2022::ID, &fee_ext(0, 0));
    e.arm(&s).unwrap();
}

#[test]
fn i9_arm_rejects_dangerous_extension_on_the_quote_mint() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let mut ext = 12u16.to_le_bytes().to_vec(); // PermanentDelegate
    ext.extend_from_slice(&32u16.to_le_bytes());
    ext.extend(vec![0u8; 32]);
    let q = anchor_lang::prelude::Pubkey::new_unique();
    put(&mut e.svm, q, token_2022::ID, mint_data(&ext));
    let mut c = e.cfg(false);
    c.allowed_quote_mints = [WSOL, q];
    let admin = e.admin.insecure_clone();
    e.set_config_as(&admin, c).unwrap();
    let (mint, ta) = e.token(token::ID, &[], 10_000);
    let s = e.synthetic_for(mint, ta, token::ID, DAMM, q);
    rejected(e.arm(&s), "DangerousExtension");
}

#[test]
fn arm_succeeds_while_paused() {
    let mut e = Env::new();
    e.init_config(true).unwrap();
    let s = e.synthetic(token::ID, &[]);
    e.arm(&s).unwrap();
}

#[test]
fn arm_rejects_a_token_account_that_is_not_the_owners_ata() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let mut s = e.synthetic(token::ID, &[]);
    // the owner's own account of the right mint, but not the ATA
    let ta = anchor_lang::prelude::Pubkey::new_unique();
    let o = e.owner.pubkey();
    put(&mut e.svm, ta, token::ID, token_acc_data(&s.mint, &o, 10_000));
    s.ta = ta;
    rejected(e.arm(&s), "NotAta");
}

#[test]
fn arm_rejects_a_foreign_token_account() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let mut s = e.synthetic(token::ID, &[]);
    // sits at the owner's ATA address but belongs to somebody else
    let o = e.owner.pubkey();
    let ta = anchor_spl::associated_token::get_associated_token_address_with_program_id(&o, &s.mint, &token::ID);
    put(&mut e.svm, ta, token::ID, token_acc_data(&s.mint, &anchor_lang::prelude::Pubkey::new_unique(), 10_000));
    s.ta = ta;
    rejected(e.arm(&s), "ConstraintTokenOwner");
}

#[test]
fn arm_twice_fails() {
    let (mut e, s) = armed();
    rejected(e.arm(&s), "already in use");
}

#[test]
fn arm_and_update_reject_bad_params() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let s = e.synthetic(token::ID, &[]);
    let p = Env::params;
    let cases = [
        (ArmParams { protected_amount: 0, ..p() }, "ZeroAmount"),
        (ArmParams { floor_q64: 0, ..p() }, "BadParams"),
        (ArmParams { b_trigger_bps: 0, ..p() }, "BadParams"),
        (ArmParams { b_trigger_bps: 10_000, ..p() }, "BadParams"),
    ];
    for (params, code) in &cases {
        rejected(e.arm_with(&s, s.quote_vault, params.clone()), code);
    }
    // stage B off: the trigger value is irrelevant
    e.arm_with(&s, s.quote_vault, ArmParams { stage_b_enabled: false, b_trigger_bps: 0, ..p() }).unwrap();
    let owner = e.owner.insecure_clone();
    for (params, code) in &cases {
        rejected(e.update_as(&owner, &s, params.clone()), code);
    }
}

#[test]
fn update_changes_terms_and_redelegates() {
    let (mut e, s) = armed();
    let p = ArmParams { floor_q64: 5 << 64, stage_b_enabled: false, b_trigger_bps: 0, protected_amount: 4_000 };
    let owner = e.owner.insecure_clone();
    e.update_as(&owner, &s, p).unwrap();
    let g = read_guard(&e, &s);
    assert_eq!((g.floor_q64, g.stage_b_enabled, g.protected_amount), (5 << 64, false, 4_000));
    assert_eq!(g.reference_quote_reserve, 5_000);
    assert_eq!(e.delegate(&s.ta), (Some(e.guard_pda(&s.mint)), 4_000));
}

#[test]
fn i6_keeper_and_strangers_cannot_update_cancel_or_reconfigure() {
    let (mut e, s) = armed();
    let keeper = e.keeper.insecure_clone();
    let p = ArmParams { floor_q64: 1, ..Env::params() };
    for who in [keeper.insecure_clone(), stranger(&mut e)] {
        rejected(e.update_as(&who, &s, p.clone()), "ConstraintSeeds");
        rejected(e.cancel_as(&who, &s), "ConstraintSeeds");
        let c = e.cfg(true);
        rejected(e.set_config_as(&who, c), "NotAdmin");
    }
    let g = read_guard(&e, &s);
    assert_eq!((g.floor_q64, g.owner, g.protected_amount), (1 << 64, e.owner.pubkey(), 1_000));
    assert_eq!(e.delegate(&s.ta).1, 1_000);
}

#[test]
fn cancel_revokes_closes_and_refunds() {
    let (mut e, s) = armed();
    let before = e.svm.get_balance(&e.owner.pubkey()).unwrap();
    e.cancel(&s).unwrap();
    assert_eq!(e.delegate(&s.ta), (None, 0));
    assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_none());
    assert!(e.svm.get_balance(&e.owner.pubkey()).unwrap() > before); // rent back (minus 5000 fee)
}

#[test]
fn cancel_keeps_a_delegation_given_to_someone_else() {
    let (mut e, s) = armed();
    let other = anchor_lang::prelude::Pubkey::new_unique();
    e.approve_to(&s, &other, 777);
    e.cancel(&s).unwrap();
    assert_eq!(e.delegate(&s.ta), (Some(other), 777));
    assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_none());
}

#[test]
fn i8_cancel_works_when_paused() {
    let (mut e, s) = armed();
    e.set_config(true, 0).unwrap();
    e.cancel(&s).unwrap();
    assert_eq!(e.delegate(&s.ta), (None, 0));
    assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_none());
}

#[test]
fn refresh_reference_is_owner_only_and_only_grows() {
    let (mut e, s) = armed();
    let (keeper, owner) = (e.keeper.insecure_clone(), e.owner.insecure_clone());
    e.set_amount(&s.quote_vault, 9_000);
    let who = stranger(&mut e);
    rejected(e.refresh_as(&keeper, &s), "ConstraintSeeds");
    rejected(e.refresh_as(&who, &s), "ConstraintSeeds");
    assert_eq!(read_guard(&e, &s).reference_quote_reserve, 5_000);
    e.refresh_as(&owner, &s).unwrap();
    assert_eq!(read_guard(&e, &s).reference_quote_reserve, 9_000);
    e.set_amount(&s.quote_vault, 2_000);
    e.refresh_as(&owner, &s).unwrap();
    assert_eq!(read_guard(&e, &s).reference_quote_reserve, 9_000, "the reference never goes down");
}

#[test]
fn refresh_reference_rejects_a_vault_that_is_not_the_pools() {
    let (mut e, s) = armed();
    let owner = e.owner.insecure_clone();
    let fake = anchor_lang::prelude::Pubkey::new_unique();
    put(&mut e.svm, fake, token::ID, token_acc_data(&WSOL, &s.pool, 1_000_000));
    let s2 = Scn { quote_vault: fake, ..s.clone() };
    rejected(e.refresh_as(&owner, &s2), "BadPool");
    assert_eq!(read_guard(&e, &s).reference_quote_reserve, 5_000);
}

#[test]
fn close_stale_needs_a_dead_guard() {
    let (mut e, s) = armed();
    let (keeper, owner) = (e.keeper.insecure_clone(), e.owner.insecure_clone());
    rejected(e.close_stale_as(&keeper, &s), "NotStale"); // live
    let who = stranger(&mut e);
    e.approve_to(&s, &anchor_lang::prelude::Pubkey::new_unique(), 5); // delegate overwritten
    rejected(e.close_stale_as(&who, &s), "NotKeeper");
    let before = e.lamports(&owner.pubkey());
    e.close_stale_as(&keeper, &s).unwrap();
    assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_none());
    assert!(e.lamports(&owner.pubkey()) > before, "rent goes to the owner");
    // empty balance, delegate still the Guard: the owner may close it too
    let s2 = e.synthetic(token::ID, &[]);
    e.arm(&s2).unwrap();
    e.set_amount(&s2.ta, 0);
    e.close_stale_as(&owner, &s2).unwrap();
}

fn close_account(e: &mut Env, k: &anchor_lang::prelude::Pubkey) {
    let a = Account { lamports: 0, data: vec![], owner: anchor_lang::system_program::ID, executable: false, rent_epoch: 0 };
    e.svm.set_account(*k, a).unwrap();
}

#[test]
fn cancel_works_after_the_owner_closed_the_ata_and_the_mint_can_be_armed_again() {
    let (mut e, s) = armed();
    close_account(&mut e, &s.ta);
    let before = e.lamports(&e.owner.pubkey());
    e.cancel(&s).unwrap();
    assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_none());
    assert!(e.lamports(&e.owner.pubkey()) > before, "rent back to the owner");
    // the ATA comes back at the same address; the mint is armable again
    let o = e.owner.pubkey();
    put(&mut e.svm, s.ta, token::ID, token_acc_data(&s.mint, &o, 10_000));
    e.arm(&s).unwrap();
}

#[test]
fn close_stale_by_the_keeper_works_after_the_owner_closed_the_ata() {
    let (mut e, s) = armed();
    close_account(&mut e, &s.ta);
    let keeper = e.keeper.insecure_clone();
    let before = e.lamports(&e.owner.pubkey());
    e.close_stale_as(&keeper, &s).unwrap();
    assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_none());
    assert!(e.lamports(&e.owner.pubkey()) > before);
    let o = e.owner.pubkey();
    put(&mut e.svm, s.ta, token::ID, token_acc_data(&s.mint, &o, 10_000));
    e.arm(&s).unwrap();
}

#[test]
fn exec_fee_is_capped_at_one_percent_in_init_and_set_config() {
    let mut e = Env::new();
    let admin = e.admin.insecure_clone();
    let mut p = e.cfg(false);
    p.exec_fee_bps = scry_guard::MAX_EXEC_FEE_BPS + 1;
    rejected(e.init_config_as(&admin, p.clone()), "FeeTooHigh");
    p.exec_fee_bps = scry_guard::MAX_EXEC_FEE_BPS;
    assert_eq!(scry_guard::MAX_EXEC_FEE_BPS, 100);
    e.init_config_as(&admin, p.clone()).unwrap();
    p.exec_fee_bps = 101;
    rejected(e.set_config_as(&admin, p.clone()), "FeeTooHigh");
    p.exec_fee_bps = 100;
    e.set_config_as(&admin, p).unwrap();
}

#[test]
fn init_config_rejects_a_foreign_program_data_account() {
    let mut e = Env::new();
    let real = anchor_lang::prelude::Pubkey::find_program_address(&[ID.as_ref()], &anchor_lang::solana_program::bpf_loader_upgradeable::ID).0;
    let fake = anchor_lang::prelude::Pubkey::new_unique();
    // a ProgramData-shaped account that names the caller as upgrade authority
    let a = e.svm.get_account(&real).unwrap();
    e.svm.set_account(fake, a).unwrap();
    let (admin, p) = (e.admin.insecure_clone(), e.cfg(false));
    rejected(e.init_config_with(&admin, p, fake), "NotAdmin");
}

#[test]
fn cancel_works_on_a_frozen_token_account_and_close_stale_refuses_it() {
    for prog in [token::ID, token_2022::ID] {
        // cancel: the SPL program would refuse `revoke` on a frozen account, so it must be skipped
        let mut e = Env::new();
        e.init_config(false).unwrap();
        let s = e.synthetic(prog, &[]);
        e.arm(&s).unwrap();
        e.freeze(&s.ta, true);
        let before = e.lamports(&e.owner.pubkey());
        e.cancel(&s).unwrap_or_else(|f| panic!("{prog}: {:?}\n{}", f.err, f.meta.logs.join("\n")));
        assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_none());
        assert!(e.lamports(&e.owner.pubkey()) > before, "rent back to the owner");
        assert_eq!(e.delegate(&s.ta), (Some(e.guard_pda(&s.mint)), 1_000), "the frozen account keeps its delegate");
        // a freeze is not "stale" (SPEC 6.3): the keeper's close_stale is refused
        let mut e = Env::new();
        e.init_config(false).unwrap();
        let s = e.synthetic(prog, &[]);
        e.arm(&s).unwrap();
        e.freeze(&s.ta, true);
        let keeper = e.keeper.insecure_clone();
        rejected(e.close_stale_as(&keeper, &s), "NotStale");
        assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_some());
    }
}

#[test]
fn cancel_rejects_a_token_program_that_does_not_own_the_token_account() {
    let (mut e, s) = armed(); // legacy Token account
    rejected(e.cancel_with_program(&s, token_2022::ID), "WrongTokenProgram");
    assert!(e.svm.get_account(&e.guard_pda(&s.mint)).is_some());
    e.cancel_with_program(&s, token::ID).unwrap();
    // Token-2022 account with the legacy program
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let s = e.synthetic(token_2022::ID, &[]);
    e.arm(&s).unwrap();
    rejected(e.cancel_with_program(&s, token::ID), "WrongTokenProgram");
    e.cancel(&s).unwrap();
}
