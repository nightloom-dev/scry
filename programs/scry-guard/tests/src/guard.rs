use anchor_lang::{AccountDeserialize, system_program, InstructionData, ToAccountMetas};
use anchor_spl::{token, token_2022};
use litesvm::{types::TransactionResult, LiteSVM};
use scry_guard::{accounts, instruction, ArmParams, ConfigParams, Guard, DAMM_V2, ID};
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

type Pubkey = anchor_lang::prelude::Pubkey;
type Account = solana_account::Account;

const SO: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../target/deploy/scry_guard.so");
const AMOUNT: u64 = 1_000;

fn mint_data(ext: &[u8]) -> Vec<u8> {
    let mut d = vec![0u8; 82];
    d[44] = 6; // decimals
    d[45] = 1; // initialized
    if !ext.is_empty() {
        d.resize(165, 0);
        d.push(1); // AccountType::Mint
        d.extend_from_slice(ext);
    }
    d
}

fn token_acc_data(mint: &Pubkey, owner: &Pubkey, amount: u64) -> Vec<u8> {
    let mut d = vec![0u8; 165];
    d[..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1; // initialized
    d
}

fn put(svm: &mut LiteSVM, key: Pubkey, owner: Pubkey, data: Vec<u8>) {
    let a = Account { lamports: 10_000_000, data, owner, executable: false, rent_epoch: 0 };
    svm.set_account(key, a).unwrap();
}

struct Env {
    svm: LiteSVM,
    admin: Keypair,
    owner: Keypair,
    config: Pubkey,
    quote: Pubkey,
    usdc: Pubkey,
    quote_vault: Pubkey,
    pool: Pubkey,
}

impl Env {
    fn new() -> Self {
        let mut svm = LiteSVM::new();
        svm.add_program_from_file(ID, SO).expect("run `anchor build` first");
        let (admin, owner) = (Keypair::new(), Keypair::new());
        svm.airdrop(&admin.pubkey(), 10_000_000_000).unwrap();
        svm.airdrop(&owner.pubkey(), 10_000_000_000).unwrap();
        let (quote, usdc, quote_vault, pool) =
            (Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique());
        put(&mut svm, quote, token::ID, mint_data(&[]));
        put(&mut svm, usdc, token::ID, mint_data(&[]));
        put(&mut svm, quote_vault, token::ID, token_acc_data(&quote, &pool, 5_000));
        put(&mut svm, pool, DAMM_V2, vec![0; 32]);
        let config = Pubkey::find_program_address(&[b"config"], &ID).0;
        Env { svm, admin, owner, config, quote, usdc, quote_vault, pool }
    }

    fn send(&mut self, ix: anchor_lang::solana_program::instruction::Instruction, signer: &Keypair) -> TransactionResult {
        let msg = Message::new_with_blockhash(&[ix], Some(&signer.pubkey()), &self.svm.latest_blockhash());
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[signer]).unwrap();
        let r = self.svm.send_transaction(tx);
        self.svm.expire_blockhash();
        r
    }

    fn cfg(&self, paused: bool) -> ConfigParams {
        ConfigParams {
            keepers: [Pubkey::new_unique(); 2],
            paused,
            allowed_quote_mints: [self.quote, Pubkey::new_unique()],
            exec_fee_bps: 0,
            treasury: Pubkey::new_unique(),
        }
    }

    fn init_config(&mut self, paused: bool) -> TransactionResult {
        let ix = anchor_lang::solana_program::instruction::Instruction {
            program_id: ID,
            accounts: accounts::InitConfig {
                admin: self.admin.pubkey(),
                config: self.config,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: instruction::InitConfig { p: self.cfg(paused) }.data(),
        };
        let admin = self.admin.insecure_clone();
        self.send(ix, &admin)
    }

    fn set_config(&mut self, signer: &Keypair, paused: bool) -> TransactionResult {
        let ix = anchor_lang::solana_program::instruction::Instruction {
            program_id: ID,
            accounts: accounts::SetConfig { admin: signer.pubkey(), config: self.config }
                .to_account_metas(None),
            data: instruction::SetConfig { p: self.cfg(paused) }.data(),
        };
        self.send(ix, signer)
    }

    /// Creates a base mint + owner token account under `program`; returns (mint, token_account).
    fn token(&mut self, program: Pubkey, ext: &[u8]) -> (Pubkey, Pubkey) {
        let (mint, ta) = (Pubkey::new_unique(), Pubkey::new_unique());
        put(&mut self.svm, mint, program, mint_data(ext));
        put(&mut self.svm, ta, program, token_acc_data(&mint, &self.owner.pubkey(), 10_000));
        (mint, ta)
    }

    fn guard_pda(&self, mint: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[b"guard", self.owner.pubkey().as_ref(), mint.as_ref()], &ID).0
    }

    fn params() -> ArmParams {
        ArmParams {
            dex: 2,
            base_is_a: true,
            floor_q64: 1 << 64,
            stage_b_enabled: true,
            b_trigger_bps: 3000,
            protected_amount: AMOUNT,
        }
    }

    fn arm(&mut self, mint: Pubkey, ta: Pubkey, program: Pubkey, quote: Pubkey, pool: Pubkey) -> TransactionResult {
        let qv = self.quote_vault;
        self.arm_with(mint, ta, program, quote, pool, qv, Self::params())
    }

    #[allow(clippy::too_many_arguments)]
    fn arm_with(&mut self, mint: Pubkey, ta: Pubkey, program: Pubkey, quote: Pubkey, pool: Pubkey, quote_vault: Pubkey, p: ArmParams) -> TransactionResult {
        let ix = anchor_lang::solana_program::instruction::Instruction {
            program_id: ID,
            accounts: accounts::Arm {
                owner: self.owner.pubkey(),
                config: self.config,
                guard: self.guard_pda(&mint),
                mint,
                token_account: ta,
                quote_mint: quote,
                pool,
                quote_vault,
                token_program: program,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: instruction::Arm { p }.data(),
        };
        let owner = self.owner.insecure_clone();
        self.send(ix, &owner)
    }

    fn cancel(&mut self, mint: Pubkey, ta: Pubkey, program: Pubkey) -> TransactionResult {
        let owner = self.owner.insecure_clone();
        self.cancel_as(&owner, mint, ta, program)
    }

    /// `signer` claims to be the owner; the Guard PDA is derived for the real owner.
    fn cancel_as(&mut self, signer: &Keypair, mint: Pubkey, ta: Pubkey, program: Pubkey) -> TransactionResult {
        let ix = anchor_lang::solana_program::instruction::Instruction {
            program_id: ID,
            accounts: accounts::Cancel {
                owner: signer.pubkey(),
                guard: self.guard_pda(&mint),
                token_account: ta,
                token_program: program,
            }
            .to_account_metas(None),
            data: instruction::Cancel {}.data(),
        };
        self.send(ix, signer)
    }

    /// (delegate, delegated_amount) of a token account.
    fn delegate(&self, ta: &Pubkey) -> (Option<Pubkey>, u64) {
        let d = self.svm.get_account(ta).unwrap().data;
        let del = (d[72] == 1).then(|| Pubkey::try_from(&d[76..108]).unwrap());
        (del, u64::from_le_bytes(d[121..129].try_into().unwrap()))
    }
}

fn rejected(r: TransactionResult, code: &str) {
    let logs = r.expect_err("must fail").meta.logs.join("\n");
    assert!(logs.contains(code), "expected {code}, got:\n{logs}");
}

#[test]
fn init_config_stores_admin() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let d = e.svm.get_account(&e.config).unwrap().data;
    assert_eq!(&d[8..40], e.admin.pubkey().as_ref());
}

#[test]
fn set_config_rejects_non_admin() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let other = Keypair::new();
    e.svm.airdrop(&other.pubkey(), 1_000_000_000).unwrap();
    rejected(e.set_config(&other, true), "NotAdmin");
    let admin = e.admin.insecure_clone();
    e.set_config(&admin, true).unwrap();
    assert_eq!(e.svm.get_account(&e.config).unwrap().data[8 + 32 + 64], 1); // paused
}

#[test]
fn arm_creates_guard_and_delegates() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = e.token(token::ID, &[]);
    let (quote, pool) = (e.quote, e.pool);
    e.arm(mint, ta, token::ID, quote, pool).unwrap();
    let gpda = e.guard_pda(&mint);
    let data = e.svm.get_account(&gpda).unwrap().data;
    let g = Guard::try_deserialize(&mut data.as_slice()).unwrap();
    assert_eq!((g.owner, g.mint, g.token_account), (e.owner.pubkey(), mint, ta));
    assert_eq!((g.pool, g.dex, g.quote_mint), (pool, 2, quote));
    assert_eq!((g.reference_quote_reserve, g.protected_amount, g.floor_q64), (5_000, AMOUNT, 1 << 64));
    assert_eq!(e.delegate(&ta), (Some(gpda), AMOUNT));
}

#[test]
fn arm_works_with_token_2022() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = e.token(token_2022::ID, &[]);
    let (quote, pool) = (e.quote, e.pool);
    e.arm(mint, ta, token_2022::ID, quote, pool).unwrap();
    assert_eq!(e.delegate(&ta), (Some(e.guard_pda(&mint)), AMOUNT));
}

#[test]
fn arm_rejects_quote_mint_not_allowed() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = e.token(token::ID, &[]);
    let (usdc, pool) = (e.usdc, e.pool);
    rejected(e.arm(mint, ta, token::ID, usdc, pool), "QuoteMintNotAllowed");
    assert!(e.svm.get_account(&e.guard_pda(&mint)).is_none());
}

#[test]
fn arm_rejects_pool_of_unknown_program() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = e.token(token::ID, &[]);
    let bad_pool = Pubkey::new_unique();
    put(&mut e.svm, bad_pool, Pubkey::new_unique(), vec![0; 32]);
    let quote = e.quote;
    rejected(e.arm(mint, ta, token::ID, quote, bad_pool), "BadPool");
}

#[test]
fn arm_rejects_dangerous_token_2022_extensions() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (quote, pool) = (e.quote, e.pool);
    // (type, payload len): PermanentDelegate=12, TransferHook=14, NonTransferable=9, Pausable=26
    for (ty, len) in [(12u16, 32usize), (14, 64), (9, 0), (26, 33)] {
        let mut ext = ty.to_le_bytes().to_vec();
        ext.extend_from_slice(&(len as u16).to_le_bytes());
        ext.extend(vec![0u8; len]);
        let (mint, ta) = e.token(token_2022::ID, &ext);
        rejected(e.arm(mint, ta, token_2022::ID, quote, pool), "DangerousExtension");
    }
}

#[test]
fn cancel_revokes_closes_and_refunds() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = e.token(token::ID, &[]);
    let (quote, pool) = (e.quote, e.pool);
    e.arm(mint, ta, token::ID, quote, pool).unwrap();
    let before = e.svm.get_balance(&e.owner.pubkey()).unwrap();
    e.cancel(mint, ta, token::ID).unwrap();
    assert_eq!(e.delegate(&ta), (None, 0));
    assert!(e.svm.get_account(&e.guard_pda(&mint)).is_none());
    assert!(e.svm.get_balance(&e.owner.pubkey()).unwrap() > before); // rent back (minus 5000 fee)
}

#[test]
fn cancel_works_when_paused() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = e.token(token::ID, &[]);
    let (quote, pool) = (e.quote, e.pool);
    e.arm(mint, ta, token::ID, quote, pool).unwrap();
    let admin = e.admin.insecure_clone();
    e.set_config(&admin, true).unwrap();
    e.cancel(mint, ta, token::ID).unwrap();
    assert!(e.svm.get_account(&e.guard_pda(&mint)).is_none());
}

#[test]
fn arm_succeeds_while_paused() {
    let mut e = Env::new();
    e.init_config(true).unwrap();
    let (mint, ta) = e.token(token::ID, &[]);
    let (quote, pool) = (e.quote, e.pool);
    e.arm(mint, ta, token::ID, quote, pool).unwrap();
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
fn arm_transfer_fee_mint() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (quote, pool) = (e.quote, e.pool);
    for (older, newer) in [(0, 100), (100, 0), (100, 100)] {
        let (mint, ta) = e.token(token_2022::ID, &fee_ext(older, newer));
        rejected(e.arm(mint, ta, token_2022::ID, quote, pool), "DangerousExtension");
    }
    let (mint, ta) = e.token(token_2022::ID, &fee_ext(0, 0));
    e.arm(mint, ta, token_2022::ID, quote, pool).unwrap();
}

#[test]
fn cancel_rejects_stranger() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = e.token(token::ID, &[]);
    let (quote, pool) = (e.quote, e.pool);
    e.arm(mint, ta, token::ID, quote, pool).unwrap();
    let stranger = Keypair::new();
    e.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    rejected(e.cancel_as(&stranger, mint, ta, token::ID), "ConstraintSeeds");
    assert!(e.svm.get_account(&e.guard_pda(&mint)).is_some());
    assert_eq!(e.delegate(&ta).1, AMOUNT);
}

#[test]
fn arm_rejects_foreign_token_account() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = (Pubkey::new_unique(), Pubkey::new_unique());
    put(&mut e.svm, mint, token::ID, mint_data(&[]));
    put(&mut e.svm, ta, token::ID, token_acc_data(&mint, &Pubkey::new_unique(), 10_000));
    let (quote, pool) = (e.quote, e.pool);
    rejected(e.arm(mint, ta, token::ID, quote, pool), "ConstraintTokenOwner");
}

#[test]
fn arm_twice_fails() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = e.token(token::ID, &[]);
    let (quote, pool) = (e.quote, e.pool);
    e.arm(mint, ta, token::ID, quote, pool).unwrap();
    rejected(e.arm(mint, ta, token::ID, quote, pool), "already in use");
}

#[test]
fn arm_rejects_bad_params() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = e.token(token::ID, &[]);
    let (quote, pool, qv) = (e.quote, e.pool, e.quote_vault);
    let p = Env::params;
    let cases = [
        (ArmParams { protected_amount: 0, ..p() }, "ZeroAmount"),
        (ArmParams { dex: 3, ..p() }, "BadDex"),
        (ArmParams { dex: 0, ..p() }, "BadDex"),
        (ArmParams { floor_q64: 0, ..p() }, "BadParams"),
        (ArmParams { b_trigger_bps: 0, ..p() }, "BadParams"),
        (ArmParams { b_trigger_bps: 10_000, ..p() }, "BadParams"),
    ];
    for (params, code) in cases {
        rejected(e.arm_with(mint, ta, token::ID, quote, pool, qv, params), code);
    }
    // stage B off: trigger value is irrelevant
    let off = ArmParams { stage_b_enabled: false, b_trigger_bps: 0, ..p() };
    e.arm_with(mint, ta, token::ID, quote, pool, qv, off).unwrap();
}

#[test]
fn arm_rejects_quote_vault_of_other_mint() {
    let mut e = Env::new();
    e.init_config(false).unwrap();
    let (mint, ta) = e.token(token::ID, &[]);
    let (quote, pool, usdc) = (e.quote, e.pool, e.usdc);
    let bad_vault = Pubkey::new_unique();
    put(&mut e.svm, bad_vault, token::ID, token_acc_data(&usdc, &pool, 1));
    rejected(e.arm_with(mint, ta, token::ID, quote, pool, bad_vault, Env::params()), "BadPool");
}
