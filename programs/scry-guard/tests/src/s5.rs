//! S5 spike (scry-2ez.15): CPI swap from a program where a PDA is the SPL delegate and the DEX "user".
//! Every test executes the real mainnet DEX binary from `fixtures/`; pool state is dumped from mainnet
//! (route (a)), nothing is built by hand. Throwaway with the `s5-spike` crate (deleted by scry-0ow.40).
use anchor_lang::{system_program, InstructionData, ToAccountMetas};
use anchor_spl::{associated_token, token, token_2022};
use litesvm::{types::TransactionResult, LiteSVM};
use s5_spike::{accounts, instruction};
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;
use std::str::FromStr;

type Pubkey = anchor_lang::prelude::Pubkey;
type Account = solana_account::Account;
type Ix = anchor_lang::solana_program::instruction::Instruction;

const FX: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures");
const SPIKE_SO: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../target/deploy/s5_spike.so");
const DAMM: Pubkey = scry_guard::DAMM_V2;
const WSOL: Pubkey = anchor_spl::token::spl_token::native_mint::ID;

fn pk(s: &str) -> Pubkey {
    Pubkey::from_str(s).unwrap()
}

/// Loads every account of `fixtures/s5/manifest.txt` (`<address> <owner> <lamports> <executable>`,
/// data in `<address>.bin`) and applies the dumped Clock sysvar.
fn load_dumps(svm: &mut LiteSVM) {
    for l in std::fs::read_to_string(format!("{FX}/s5/manifest.txt")).unwrap().lines() {
        let f: Vec<&str> = l.split(' ').collect();
        let data = std::fs::read(format!("{FX}/s5/{}.bin", f[0])).unwrap();
        if f[0] == "SysvarC1ock11111111111111111111111111111111" {
            let n = |i: usize| u64::from_le_bytes(data[i * 8..i * 8 + 8].try_into().unwrap());
            let clock = anchor_lang::prelude::Clock {
                slot: n(0),
                epoch_start_timestamp: n(1) as i64,
                epoch: n(2),
                leader_schedule_epoch: n(3),
                unix_timestamp: n(4) as i64,
            };
            svm.set_sysvar(&clock);
            continue;
        }
        let a = Account { lamports: f[2].parse().unwrap(), data, owner: pk(f[1]), executable: f[3] == "1", rent_epoch: 0 };
        svm.set_account(pk(f[0]), a).unwrap();
    }
}

fn token_acc(mint: &Pubkey, owner: &Pubkey, amount: u64) -> Vec<u8> {
    let mut d = vec![0u8; 165];
    d[..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1;
    d
}

struct Env {
    svm: LiteSVM,
    keeper: Keypair,
    owner: Keypair,
    base_mint: Pubkey,
    base_prog: Pubkey,
    owner_base: Pubkey,
    guard: Pubkey,
    temp_in: Pubkey,
    temp_quote: Pubkey,
}

impl Env {
    /// `base_amount` tokens of `base_mint` (dumped from mainnet) on the owner's account, delegated to the guard PDA.
    fn new(base_mint: Pubkey, base_prog: Pubkey, base_amount: u64, delegated: u64) -> Self {
        let mut svm = LiteSVM::new();
        load_dumps(&mut svm);
        svm.add_program(s5_spike::ID, &std::fs::read(SPIKE_SO).expect("run `anchor build` first")).unwrap();
        let (keeper, owner) = (Keypair::new(), Keypair::new());
        svm.airdrop(&keeper.pubkey(), 10_000_000_000).unwrap();
        svm.airdrop(&owner.pubkey(), 1_000_000_000).unwrap();
        let guard = Pubkey::find_program_address(&[b"guard", owner.pubkey().as_ref(), base_mint.as_ref()], &s5_spike::ID).0;
        let owner_base = Pubkey::new_unique();
        let a = Account {
            lamports: 10_000_000,
            data: token_acc(&base_mint, &owner.pubkey(), base_amount),
            owner: base_prog,
            executable: false,
            rent_epoch: 0,
        };
        svm.set_account(owner_base, a).unwrap();
        let ata = |mint, prog| associated_token::get_associated_token_address_with_program_id(&guard, mint, prog);
        let mut e = Env {
            svm,
            keeper,
            owner,
            base_mint,
            base_prog,
            owner_base,
            guard,
            temp_in: ata(&base_mint, &base_prog),
            temp_quote: ata(&WSOL, &token::ID),
        };
        // the owner delegates to the guard PDA with a real SPL approve (what `arm` does)
        let dec = e.svm.get_account(&base_mint).unwrap().data[44];
        let ix = token_2022::spl_token_2022::instruction::approve_checked(
            &base_prog, &owner_base, &base_mint, &guard, &e.owner.pubkey(), &[], delegated, dec,
        )
        .unwrap();
        let owner = e.owner.insecure_clone();
        e.send(&[ix], &owner).unwrap();
        e
    }

    fn send(&mut self, ixs: &[Ix], signer: &Keypair) -> TransactionResult {
        let msg = Message::new_with_blockhash(ixs, Some(&signer.pubkey()), &self.svm.latest_blockhash());
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[signer]).unwrap();
        let r = self.svm.send_transaction(tx);
        self.svm.expire_blockhash();
        r
    }

    /// `dex`: (program, ix data, accounts in DEX order as (key, writable)).
    fn swap(&mut self, amount: u64, min_out: u64, dex: (Pubkey, Vec<u8>, Vec<(Pubkey, bool)>)) -> TransactionResult {
        let mut metas = accounts::SwapViaGuard {
            keeper: self.keeper.pubkey(),
            owner: self.owner.pubkey(),
            guard: self.guard,
            base_mint: self.base_mint,
            quote_mint: WSOL,
            owner_base: self.owner_base,
            temp_in: self.temp_in,
            temp_quote: self.temp_quote,
            base_program: self.base_prog,
            quote_program: token::ID,
            dex_program: dex.0,
            associated_token_program: associated_token::ID,
            system_program: system_program::ID,
        }
        .to_account_metas(None);
        for (k, w) in dex.2 {
            metas.push(if w { anchor_lang::prelude::AccountMeta::new(k, false) } else { anchor_lang::prelude::AccountMeta::new_readonly(k, false) });
        }
        let ix = Ix {
            program_id: s5_spike::ID,
            accounts: metas,
            data: instruction::SwapViaGuard { amount, min_out, dex_data: dex.1 }.data(),
        };
        let keeper = self.keeper.insecure_clone();
        self.send(&[ix], &keeper)
    }

    fn lamports(&self, k: &Pubkey) -> u64 {
        self.svm.get_account(k).map_or(0, |a| a.lamports)
    }

    fn amount(&self, k: &str) -> u64 {
        self.amount_of(&pk(k))
    }

    fn amount_of(&self, k: &Pubkey) -> u64 {
        u64::from_le_bytes(self.svm.get_account(k).unwrap().data[64..72].try_into().unwrap())
    }

    fn delegated(&self, k: &Pubkey) -> u64 {
        u64::from_le_bytes(self.svm.get_account(k).unwrap().data[121..129].try_into().unwrap())
    }

    fn gone(&self, k: &Pubkey) -> bool {
        self.svm.get_account(k).is_none_or(|a| a.lamports == 0)
    }
}

// ---- DAMM v2 (pool dumped from mainnet, quote = wSOL = token A, base = Token-2022 mint = token B) ----
const POOL: &str = "vXARcpVd5D4H1M6c7LhXSebdQiUiAehnftD7wcBpoKE";
const VAULT_A: &str = "E16irG4cd6HPh2WLSgrnSYd8cHyLMLi1Mr8xjceDmEHR";
const VAULT_B: &str = "AJWW5RUqYtHdmSQFaizZxDzxvqnCAEns8jxrt1F5ucD6";
const MINT_B: &str = "GGVXig6dBc1neZKVzcVqF5zNuFJi43edE3bchtmux6Dn";
const POOL_AUTH: &str = "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC";
const SWAP2: [u8; 8] = [65, 75, 63, 76, 235, 91, 91, 136];
const SWAP: [u8; 8] = [248, 198, 158, 145, 225, 117, 135, 200];
const SELL: u64 = 1_000_000_000_000; // 1M tokens (6 decimals), about 0.39 SOL at the dumped price
const WSOL_ATA_RENT: u64 = 754_475; // 165-byte account at the dumped rent (matches the 165-byte vault dump)

fn damm_swap_ix(env: &Env, disc: [u8; 8], amount: u64, min_out: u64) -> (Pubkey, Vec<u8>, Vec<(Pubkey, bool)>) {
    let mut d = disc.to_vec();
    d.extend_from_slice(&amount.to_le_bytes());
    d.extend_from_slice(&min_out.to_le_bytes());
    if disc == SWAP2 {
        d.push(0); // SwapMode::ExactIn
    }
    // DAMM v2 IDL order (idls/damm_v2_cp_amm.json); input = token B (base), output = token A (wSOL)
    let list = vec![
        (pk(POOL_AUTH), false),
        (pk(POOL), true),
        (env.temp_in, true),    // input_token_account
        (env.temp_quote, true), // output_token_account
        (pk(VAULT_A), true),
        (pk(VAULT_B), true),
        (WSOL, false),          // token_a_mint
        (pk(MINT_B), false),    // token_b_mint
        (env.guard, false),     // payer: the guard PDA, signed by the spike with its seeds
        (token::ID, false),     // token_a_program
        (token_2022::ID, false), // token_b_program
        (DAMM, false),          // referral_token_account: None = the program id
        (Pubkey::find_program_address(&[b"__event_authority"], &DAMM).0, false),
        (DAMM, false),
    ];
    (DAMM, d, list)
}

fn run_damm(disc: [u8; 8]) {
    let mut e = Env::new(pk(MINT_B), token_2022::ID, SELL, SELL);
    e.svm.add_program(DAMM, &std::fs::read(format!("{FX}/damm_v2.so")).unwrap()).unwrap();
    let (owner_k, keeper_k) = (e.owner.pubkey(), e.keeper.pubkey());
    let (own_lam, vb_a, vb_b) = (e.lamports(&owner_k), e.amount(VAULT_A), e.amount(VAULT_B));
    let ix = damm_swap_ix(&e, disc, SELL, 1);
    let r = e.swap(SELL, 1, ix).unwrap_or_else(|f| panic!("swap failed: {:?}\n{}", f.err, f.meta.logs.join("\n")));
    eprintln!("DAMM {:?}: compute units {}", disc, r.compute_units_consumed);
    assert!(r.logs.iter().any(|l| l.contains(&format!("Program {DAMM} success"))), "real DAMM program must have run");
    // owner: base tokens down by the amount, delegation used up
    assert_eq!(e.amount_of(&e.owner_base), 0);
    assert_eq!(e.delegated(&e.owner_base), 0);
    // owner got native SOL (wSOL out + closed account rent), no wSOL account left
    let got = e.lamports(&owner_k) - own_lam;
    assert!(got > WSOL_ATA_RENT, "owner must receive the quote");
    let out = got - WSOL_ATA_RENT;
    assert!(out > 300_000_000 && out < 400_000_000, "~0.39 SOL expected, got {out}");
    // the pool really moved: vault A paid out, vault B received exactly the amount
    assert_eq!(vb_a - e.amount(VAULT_A), out, "vault A pays out exactly what the owner got");
    assert_eq!(e.amount(VAULT_B) - vb_b, SELL);
    // temporary accounts closed, nothing remains with the PDA
    assert!(e.gone(&e.temp_in) && e.gone(&e.temp_quote));
    // keeper paid the tx fee and the rent of temp_quote (that rent goes to the owner with the wSOL close);
    // the rent of temp_in came back at its close
    let lost = 10_000_000_000 - e.lamports(&keeper_k);
    assert_eq!(lost, WSOL_ATA_RENT + 5_000, "keeper lost {lost}");
}

#[test]
fn damm_v2_swap2_exact_in_sells_token2022_base_for_native_sol() {
    run_damm(SWAP2);
}

#[test]
fn damm_v2_swap_exact_in_sells_token2022_base_for_native_sol() {
    run_damm(SWAP);
}

#[test]
fn damm_v2_slippage_failure_leaves_no_trace() {
    let mut e = Env::new(pk(MINT_B), token_2022::ID, SELL, SELL);
    e.svm.add_program(DAMM, &std::fs::read(format!("{FX}/damm_v2.so")).unwrap()).unwrap();
    let ix = damm_swap_ix(&e, SWAP2, SELL, u64::MAX); // DAMM itself must refuse
    let f = e.swap(SELL, u64::MAX, ix).expect_err("min_out unreachable");
    assert_eq!(format!("{:?}", f.err), "InstructionError(0, Custom(6002))", "DAMM ExceededSlippage");
    assert!(f.meta.logs.iter().any(|l| l.contains(&format!("Program {DAMM} invoke"))), "DAMM must have been reached");
    assert_eq!(e.amount_of(&e.owner_base), SELL);
    assert_eq!(e.delegated(&e.owner_base), SELL);
    assert!(e.gone(&e.temp_in) && e.gone(&e.temp_quote));
}

#[test]
fn damm_v2_cannot_pull_more_than_delegated() {
    let mut e = Env::new(pk(MINT_B), token_2022::ID, SELL, SELL / 2);
    e.svm.add_program(DAMM, &std::fs::read(format!("{FX}/damm_v2.so")).unwrap()).unwrap();
    let ix = damm_swap_ix(&e, SWAP2, SELL, 1);
    let f = e.swap(SELL, 1, ix).expect_err("delegate allowance is half of the amount");
    assert_eq!(format!("{:?}", f.err), "InstructionError(0, Custom(1))", "Token-2022 InsufficientFunds");
    assert!(!f.meta.logs.iter().any(|l| l.contains(&format!("Program {DAMM} invoke"))), "DAMM must not be reached");
    assert_eq!(e.amount_of(&e.owner_base), SELL);
}

// ---- PumpSwap (pool dumped from mainnet, quote = wSOL, base = Token-2022 pump.fun mint) ----
const PUMP: Pubkey = scry_guard::PUMPSWAP;
const P_POOL: &str = "4VEgaVWbw6eXqWAVpnsCe5saxosMz2UZSPuQcMShXCxQ";
const P_MINT: &str = "Hhyyw6WLsDPzxfSVohAW7TL88p7DJCv75eU2Bb8hBVxg";
const P_VAULT_BASE: &str = "26xwt94RM5w5nf4s9KeXc71Gz66MUvsg22K1TUQxXprK";
const P_VAULT_QUOTE: &str = "9CsTF3seeMT749kgkjgmGqhxhUJmHCvMSFF8vTNWg9Nd";
const P_PROTOCOL_FEE_ATA: &str = "3bDoPPEaDWRk1mSt4SCq5gS5gygjKVu35uxqisha1m8k";
const P_CREATOR_VAULT_ATA: &str = "8pEPfRCRnGAepnXQV5cf77YfZLyY2byZi1hu9TtiNMTe";
const P_EXTRA_OWNER: &str = "9M4giFFMxmFGXtc3feFzRai56WbBqehoSeRE5GK7gf7"; // #22, fee-program account (derivation open)
const P_EXTRA_ATA: &str = "GAFuhgcd328SkkBYHpfadzmef9hTGAFRCi9QoCnsZQug"; // #23

fn pump_sell_ix(env: &Env, amount: u64, min_out: u64) -> (Pubkey, Vec<u8>, Vec<(Pubkey, bool)>) {
    let mut d = vec![51, 230, 133, 164, 1, 127, 131, 173];
    d.extend_from_slice(&amount.to_le_bytes());
    d.extend_from_slice(&min_out.to_le_bytes());
    // order of the live `sell` transactions on mainnet (24 accounts: the 21 of the on-chain IDL
    // plus three trailing accounts the IDL does not list); writability as in those transactions.
    // Without the last three the program fails with 6062 (see the negative test).
    let list = vec![
        (pk(P_POOL), true),
        (env.guard, true), // user: the guard PDA (also the signer)
        (pk("ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw"), false), // global_config
        (pk(P_MINT), false),
        (WSOL, false),
        (env.temp_in, true),    // user_base_token_account
        (env.temp_quote, true), // user_quote_token_account
        (pk(P_VAULT_BASE), true),
        (pk(P_VAULT_QUOTE), true),
        (pk("EAN7utdjyxhKVaqA69DRyxW5ffBhnidRZfifmfhwUgPm"), false), // protocol_fee_recipient
        (pk(P_PROTOCOL_FEE_ATA), true), // its wSOL ATA
        (token_2022::ID, false),
        (token::ID, false),
        (system_program::ID, false),
        (associated_token::ID, false),
        (pk("GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR"), false), // event_authority
        (PUMP, false),
        (pk(P_CREATOR_VAULT_ATA), true), // coin_creator_vault_ata
        (pk("6Dv2J9ZzhxkVmpLSYjLjM61qJwsnrbfPuQ2uPCsAnCME"), false), // coin_creator_vault_authority
        (pk("5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx"), false), // fee_config
        (pk("pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ"), false),  // fee_program
        (Pubkey::find_program_address(&[b"pool-v2", pk(P_MINT).as_ref()], &PUMP).0, false), // #21 pool-v2 PDA (not on chain)
        (pk(P_EXTRA_OWNER), false), // #22 fee-program account
        (pk(P_EXTRA_ATA), true),    // #23 wSOL ATA of #22
    ];
    (PUMP, d, list)
}

#[test]
fn pumpswap_sell_token2022_base_for_native_sol() {
    let mut e = Env::new(pk(P_MINT), token_2022::ID, SELL, SELL);
    e.svm.add_program(PUMP, &std::fs::read(format!("{FX}/pump_swap.so")).unwrap()).unwrap();
    e.svm.add_program(pk("pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ"), &std::fs::read(format!("{FX}/pump_fee.so")).unwrap()).unwrap();
    let (owner_k, keeper_k) = (e.owner.pubkey(), e.keeper.pubkey());
    let (own_lam, vq, vb) = (e.lamports(&owner_k), e.amount(P_VAULT_QUOTE), e.amount(P_VAULT_BASE));
    let fee_accs = [P_PROTOCOL_FEE_ATA, P_CREATOR_VAULT_ATA, P_EXTRA_ATA];
    let fees_before: u64 = fee_accs.iter().map(|a| e.amount(a)).sum();
    let ix = pump_sell_ix(&e, SELL, 1);
    let r = e.swap(SELL, 1, ix).unwrap_or_else(|f| panic!("sell failed: {:?}\n{}", f.err, f.meta.logs.join("\n")));
    eprintln!("PUMP sell: compute units {}", r.compute_units_consumed);
    assert!(r.logs.iter().any(|l| l.contains(&format!("Program {PUMP} success"))), "real PumpSwap must have run");
    assert_eq!(e.amount_of(&e.owner_base), 0);
    assert_eq!(e.delegated(&e.owner_base), 0);
    let out = e.lamports(&owner_k) - own_lam - WSOL_ATA_RENT;
    assert!(out > 400_000_000 && out < 600_000_000, "~0.5 SOL expected, got {out}");
    // vault quote pays out = what the owner got + protocol fee + creator fee + the extra fee account
    let fees: u64 = fee_accs.iter().map(|a| e.amount(a)).sum::<u64>() - fees_before;
    assert!(fees > 0);
    assert_eq!(vq - e.amount(P_VAULT_QUOTE), out + fees);
    assert_eq!(e.amount(P_VAULT_BASE) - vb, SELL);
    assert!(e.gone(&e.temp_in) && e.gone(&e.temp_quote));
    assert_eq!(10_000_000_000 - e.lamports(&keeper_k), WSOL_ATA_RENT + 5_000);
}

#[test]
fn pumpswap_sell_with_only_the_21_idl_accounts_fails_with_invalid_pool_v2() {
    let mut e = Env::new(pk(P_MINT), token_2022::ID, SELL, SELL);
    e.svm.add_program(PUMP, &std::fs::read(format!("{FX}/pump_swap.so")).unwrap()).unwrap();
    e.svm.add_program(pk("pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ"), &std::fs::read(format!("{FX}/pump_fee.so")).unwrap()).unwrap();
    let (program, data, mut list) = pump_sell_ix(&e, SELL, 1);
    list.truncate(21);
    let f = e.swap(SELL, 1, (program, data, list)).expect_err("21 accounts must fail");
    assert_eq!(format!("{:?}", f.err), "InstructionError(0, Custom(6062))", "InvalidPoolV2");
    assert_eq!(e.amount_of(&e.owner_base), SELL);
}

/// The three trailing `sell` accounts: #21 is the pAMM PDA `["pool-v2", base_mint]` and #23 is the wSOL ATA of #22.
#[test]
fn pumpswap_trailing_accounts_derivation() {
    let e = Env::new(pk(P_MINT), token_2022::ID, SELL, SELL);
    let list = pump_sell_ix(&e, SELL, 1).2;
    assert_eq!(list[21].0, pk("9DV5StyXNCgbPE4nvh11Ao9fHoMa7AzmyFNie9zHJTFo"));
    assert_eq!(
        associated_token::get_associated_token_address_with_program_id(&pk(P_EXTRA_OWNER), &WSOL, &token::ID),
        pk(P_EXTRA_ATA)
    );
}
