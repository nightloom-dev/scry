//! Shared LiteSVM environment: the real `scry_guard` binary, optional real DEX binaries and dumped
//! mainnet pools from `fixtures/` (see docs/spikes/S5.md for where they come from).
use anchor_lang::{system_program, InstructionData, ToAccountMetas};
use anchor_spl::{associated_token, token, token_2022};
use litesvm::{types::TransactionResult, LiteSVM};
use anchor_lang::AccountDeserialize;
use scry_guard::{accounts, instruction, ArmParams, ConfigParams, Guard, Stage, ID};
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;
use std::str::FromStr;

pub type Pubkey = anchor_lang::prelude::Pubkey;
pub type Account = solana_account::Account;
pub type Ix = anchor_lang::solana_program::instruction::Instruction;
pub type AMeta = anchor_lang::prelude::AccountMeta;

pub const FX: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures");
pub const SO: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../target/deploy/scry_guard.so");
pub const WSOL: Pubkey = anchor_spl::token::spl_token::native_mint::ID;
pub const DAMM: Pubkey = scry_guard::DAMM_V2;
pub const PUMP: Pubkey = scry_guard::PUMPSWAP;
pub use scry_guard::dex::{POOL_DISC, PUMP_FEE as PFEE};
pub const SELL: u64 = 1_000_000_000_000; // 1M tokens (6 decimals), about 0.39 SOL on the dumped DAMM pool
pub const WSOL_ATA_RENT: u64 = 754_475; // 165-byte account at the dumped rent

pub fn pk(s: &str) -> Pubkey {
    Pubkey::from_str(s).unwrap()
}

pub fn mint_data(ext: &[u8]) -> Vec<u8> {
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

pub fn token_acc_data(mint: &Pubkey, owner: &Pubkey, amount: u64) -> Vec<u8> {
    let mut d = vec![0u8; 165];
    d[..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1; // initialized
    d
}

pub fn put(svm: &mut LiteSVM, key: Pubkey, owner: Pubkey, data: Vec<u8>) {
    let a = Account { lamports: 10_000_000, data, owner, executable: false, rent_epoch: 0 };
    svm.set_account(key, a).unwrap();
}

/// A pool account with the real layout (offsets of docs/spikes/S5.md) and the given keys; only for `arm`-level tests.
pub fn synthetic_pool(owner: Pubkey, base: &Pubkey, quote: &Pubkey, vault_base: &Pubkey, vault_quote: &Pubkey) -> Vec<u8> {
    let mut d = vec![0u8; 1112];
    d[..8].copy_from_slice(&POOL_DISC);
    let mut set = |at: usize, k: &Pubkey| d[at..at + 32].copy_from_slice(k.as_ref());
    if owner == DAMM {
        // base = token B, quote = token A
        set(168, quote);
        set(200, base);
        set(232, vault_quote);
        set(264, vault_base);
    } else {
        set(43, base);
        set(75, quote);
        set(139, vault_base);
        set(171, vault_quote);
    }
    d
}

/// Everything `arm`/`execute` need about one guarded token.
#[derive(Clone)]
pub struct Scn {
    pub mint: Pubkey,
    pub base_prog: Pubkey,
    pub ta: Pubkey,
    pub pool: Pubkey,
    pub quote_mint: Pubkey,
    pub quote_prog: Pubkey,
    pub base_vault: Pubkey,
    pub quote_vault: Pubkey,
    pub dex: Pubkey,
    pub extra: Vec<(Pubkey, bool)>, // remaining accounts of `execute`
}

pub struct Env {
    pub svm: LiteSVM,
    pub admin: Keypair,
    pub owner: Keypair,
    pub keeper: Keypair,
    pub treasury: Pubkey,
    pub usdc: Pubkey,
    pub config: Pubkey,
}

impl Env {
    /// scry_guard loaded with `admin` as upgrade authority; no config yet.
    pub fn new() -> Self {
        let mut svm = LiteSVM::new();
        svm.add_program_from_file(ID, SO).expect("run `anchor build` first");
        let (admin, owner, keeper) = (Keypair::new(), Keypair::new(), Keypair::new());
        for k in [&admin, &owner, &keeper] {
            svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
        }
        // LiteSVM deploys with no upgrade authority; give the ProgramData one (layout: u32 tag 3, u64 slot, Option<Pubkey>)
        let pd = Pubkey::find_program_address(&[ID.as_ref()], &anchor_lang::solana_program::bpf_loader_upgradeable::ID).0;
        let mut a = svm.get_account(&pd).unwrap();
        a.data[12] = 1;
        a.data[13..45].copy_from_slice(admin.pubkey().as_ref());
        svm.set_account(pd, a).unwrap();
        let usdc = Pubkey::new_unique();
        put(&mut svm, usdc, token::ID, mint_data(&[]));
        let config = Pubkey::find_program_address(&[b"config"], &ID).0;
        Env { svm, admin, owner, keeper, treasury: Pubkey::new_unique(), usdc, config }
    }

    pub fn load_dumps(&mut self) {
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
                self.svm.set_sysvar(&clock);
                continue;
            }
            let a = Account { lamports: f[2].parse().unwrap(), data, owner: pk(f[1]), executable: f[3] == "1", rent_epoch: 0 };
            self.svm.set_account(pk(f[0]), a).unwrap();
        }
    }

    pub fn load_dex(&mut self) {
        self.svm.add_program(DAMM, &std::fs::read(format!("{FX}/damm_v2.so")).unwrap()).unwrap();
        self.svm.add_program(PUMP, &std::fs::read(format!("{FX}/pump_swap.so")).unwrap()).unwrap();
        self.svm.add_program(PFEE, &std::fs::read(format!("{FX}/pump_fee.so")).unwrap()).unwrap();
    }

    pub fn send(&mut self, ixs: &[Ix], signer: &Keypair) -> TransactionResult {
        let msg = Message::new_with_blockhash(ixs, Some(&signer.pubkey()), &self.svm.latest_blockhash());
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[signer]).unwrap();
        let r = self.svm.send_transaction(tx);
        self.svm.expire_blockhash();
        r
    }

    pub fn cfg(&self, paused: bool) -> ConfigParams {
        ConfigParams {
            keepers: [self.keeper.pubkey(), Pubkey::new_unique()],
            paused,
            allowed_quote_mints: [WSOL, self.usdc],
            exec_fee_bps: 0,
            treasury: self.treasury,
        }
    }

    fn program_accounts(&self) -> (Pubkey, Pubkey) {
        (ID, Pubkey::find_program_address(&[ID.as_ref()], &anchor_lang::solana_program::bpf_loader_upgradeable::ID).0)
    }

    pub fn init_config_as(&mut self, signer: &Keypair, p: ConfigParams) -> TransactionResult {
        let program_data = self.program_accounts().1;
        self.init_config_with(signer, p, program_data)
    }

    pub fn init_config_with(&mut self, signer: &Keypair, p: ConfigParams, program_data: Pubkey) -> TransactionResult {
        let program = ID;
        let ix = Ix {
            program_id: ID,
            accounts: accounts::InitConfig { admin: signer.pubkey(), config: self.config, program, program_data, system_program: system_program::ID }
                .to_account_metas(None),
            data: instruction::InitConfig { p }.data(),
        };
        self.send(&[ix], signer)
    }

    pub fn init_config(&mut self, paused: bool) -> TransactionResult {
        let (admin, p) = (self.admin.insecure_clone(), self.cfg(paused));
        self.init_config_as(&admin, p)
    }

    pub fn set_config_as(&mut self, signer: &Keypair, p: ConfigParams) -> TransactionResult {
        let ix = Ix {
            program_id: ID,
            accounts: accounts::SetConfig { admin: signer.pubkey(), config: self.config }.to_account_metas(None),
            data: instruction::SetConfig { p }.data(),
        };
        self.send(&[ix], signer)
    }

    pub fn set_config(&mut self, paused: bool, fee_bps: u16) -> TransactionResult {
        let (admin, mut p) = (self.admin.insecure_clone(), self.cfg(paused));
        p.exec_fee_bps = fee_bps;
        self.set_config_as(&admin, p)
    }

    pub fn guard_pda(&self, mint: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[b"guard", self.owner.pubkey().as_ref(), mint.as_ref()], &ID).0
    }

    /// Mint (optionally with extension bytes) plus an owner token account holding `amount`, under `program`.
    pub fn token(&mut self, program: Pubkey, ext: &[u8], amount: u64) -> (Pubkey, Pubkey) {
        let mint = Pubkey::new_unique();
        let o = self.owner.pubkey();
        let ta = associated_token::get_associated_token_address_with_program_id(&o, &mint, &program);
        put(&mut self.svm, mint, program, mint_data(ext));
        put(&mut self.svm, ta, program, token_acc_data(&mint, &o, amount));
        (mint, ta)
    }

    /// Synthetic scenario: a DAMM-layout pool over fresh mints/vaults (quote = wSOL, vault holds 5000).
    pub fn synthetic(&mut self, base_prog: Pubkey, ext: &[u8]) -> Scn {
        let (mint, ta) = self.token(base_prog, ext, 10_000);
        self.synthetic_for(mint, ta, base_prog, DAMM, WSOL)
    }

    pub fn synthetic_for(&mut self, mint: Pubkey, ta: Pubkey, base_prog: Pubkey, dex: Pubkey, quote_mint: Pubkey) -> Scn {
        let (pool, bv, qv) = (Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique());
        put(&mut self.svm, bv, base_prog, token_acc_data(&mint, &pool, 5_000));
        put(&mut self.svm, qv, token::ID, token_acc_data(&quote_mint, &pool, 5_000));
        if self.svm.get_account(&quote_mint).is_none() {
            put(&mut self.svm, quote_mint, token::ID, mint_data(&[]));
        }
        put(&mut self.svm, pool, dex, synthetic_pool(dex, &mint, &quote_mint, &bv, &qv));
        Scn { mint, base_prog, ta, pool, quote_mint, quote_prog: token::ID, base_vault: bv, quote_vault: qv, dex, extra: vec![] }
    }

    pub fn params() -> ArmParams {
        ArmParams { floor_q64: 1 << 64, stage_b_enabled: true, b_trigger_bps: 3000, protected_amount: 1_000 }
    }

    pub fn arm(&mut self, s: &Scn) -> TransactionResult {
        self.arm_with(s, s.quote_vault, Self::params())
    }

    pub fn arm_ix(&self, s: &Scn, quote_vault: Pubkey, p: ArmParams) -> Ix {
        Ix {
            program_id: ID,
            accounts: accounts::Arm {
                owner: self.owner.pubkey(),
                config: self.config,
                guard: self.guard_pda(&s.mint),
                mint: s.mint,
                token_account: s.ta,
                quote_mint: s.quote_mint,
                pool: s.pool,
                quote_vault,
                token_program: s.base_prog,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
            data: instruction::Arm { p }.data(),
        }
    }

    pub fn arm_with(&mut self, s: &Scn, quote_vault: Pubkey, p: ArmParams) -> TransactionResult {
        let (ix, owner) = (self.arm_ix(s, quote_vault, p), self.owner.insecure_clone());
        self.send(&[ix], &owner)
    }

    pub fn update_as(&mut self, signer: &Keypair, s: &Scn, p: ArmParams) -> TransactionResult {
        let ix = Ix {
            program_id: ID,
            accounts: accounts::Update {
                owner: signer.pubkey(),
                guard: self.guard_pda(&s.mint),
                mint: s.mint,
                token_account: s.ta,
                token_program: s.base_prog,
            }
            .to_account_metas(None),
            data: instruction::Update { p }.data(),
        };
        self.send(&[ix], signer)
    }

    pub fn cancel_as(&mut self, signer: &Keypair, s: &Scn) -> TransactionResult {
        self.cancel_signed(signer, s, s.base_prog)
    }

    /// `cancel` with an explicit token program, to test the binding to the account's owner program.
    pub fn cancel_with_program(&mut self, s: &Scn, token_program: Pubkey) -> TransactionResult {
        let o = self.owner.insecure_clone();
        self.cancel_signed(&o, s, token_program)
    }

    fn cancel_signed(&mut self, signer: &Keypair, s: &Scn, token_program: Pubkey) -> TransactionResult {
        let ix = Ix {
            program_id: ID,
            accounts: accounts::Cancel { owner: signer.pubkey(), guard: self.guard_pda(&s.mint), token_account: s.ta, token_program }
                .to_account_metas(None),
            data: instruction::Cancel {}.data(),
        };
        self.send(&[ix], signer)
    }

    /// Issuer freezes (`true`) or thaws the token account: state byte 108 is 2 = Frozen, 1 = Initialized.
    pub fn freeze(&mut self, k: &Pubkey, frozen: bool) {
        let mut a = self.svm.get_account(k).unwrap();
        a.data[108] = if frozen { 2 } else { 1 };
        self.svm.set_account(*k, a).unwrap();
    }

    pub fn cancel(&mut self, s: &Scn) -> TransactionResult {
        let o = self.owner.insecure_clone();
        self.cancel_as(&o, s)
    }

    pub fn refresh_as(&mut self, signer: &Keypair, s: &Scn) -> TransactionResult {
        let ix = Ix {
            program_id: ID,
            accounts: accounts::RefreshReference {
                owner: signer.pubkey(),
                guard: self.guard_pda(&s.mint),
                pool: s.pool,
                quote_vault: s.quote_vault,
            }
            .to_account_metas(None),
            data: instruction::RefreshReference {}.data(),
        };
        self.send(&[ix], signer)
    }

    pub fn close_stale_as(&mut self, signer: &Keypair, s: &Scn) -> TransactionResult {
        let ix = Ix {
            program_id: ID,
            accounts: accounts::CloseStale {
                signer: signer.pubkey(),
                config: self.config,
                guard: self.guard_pda(&s.mint),
                owner: self.owner.pubkey(),
                token_account: s.ta,
            }
            .to_account_metas(None),
            data: instruction::CloseStale {}.data(),
        };
        self.send(&[ix], signer)
    }

    /// The `execute` instruction with every account at its honest value; tests tamper with the result.
    pub fn execute_ix(&self, s: &Scn, stage: Stage, min_out_b: u64) -> Ix {
        let guard = self.guard_pda(&s.mint);
        let ata = |w: &Pubkey, m: &Pubkey, p: &Pubkey| associated_token::get_associated_token_address_with_program_id(w, m, p);
        let native = s.quote_mint == WSOL;
        let mut metas = accounts::Execute {
            keeper: self.keeper.pubkey(),
            config: self.config,
            guard,
            owner: self.owner.pubkey(),
            mint: s.mint,
            quote_mint: s.quote_mint,
            token_account: s.ta,
            temp_in: ata(&guard, &s.mint, &s.base_prog),
            temp_quote: ata(&guard, &s.quote_mint, &s.quote_prog),
            pool: s.pool,
            base_vault: s.base_vault,
            quote_vault: s.quote_vault,
            base_program: s.base_prog,
            quote_program: s.quote_prog,
            dex_program: s.dex,
            owner_quote: (!native).then(|| ata(&self.owner.pubkey(), &s.quote_mint, &s.quote_prog)),
            treasury_quote: Some(ata(&self.treasury, &s.quote_mint, &s.quote_prog)),
            treasury: self.treasury,
            associated_token_program: associated_token::ID,
            system_program: system_program::ID,
        }
        .to_account_metas(None);
        for (k, w) in &s.extra {
            metas.push(if *w { AMeta::new(*k, false) } else { AMeta::new_readonly(*k, false) });
        }
        Ix { program_id: ID, accounts: metas, data: instruction::Execute { stage, min_out_b }.data() }
    }

    pub fn execute(&mut self, s: &Scn, stage: Stage, min_out_b: u64) -> TransactionResult {
        let (ix, k) = (self.execute_ix(s, stage, min_out_b), self.keeper.insecure_clone());
        self.send(&[ix], &k)
    }

    pub fn lamports(&self, k: &Pubkey) -> u64 {
        self.svm.get_account(k).map_or(0, |a| a.lamports)
    }

    pub fn amount(&self, k: &Pubkey) -> u64 {
        u64::from_le_bytes(self.svm.get_account(k).unwrap().data[64..72].try_into().unwrap())
    }

    /// (delegate, delegated_amount) of a token account.
    pub fn delegate(&self, ta: &Pubkey) -> (Option<Pubkey>, u64) {
        let d = self.svm.get_account(ta).unwrap().data;
        let del = (d[72] == 1).then(|| Pubkey::try_from(&d[76..108]).unwrap());
        (del, u64::from_le_bytes(d[121..129].try_into().unwrap()))
    }

    pub fn gone(&self, k: &Pubkey) -> bool {
        self.svm.get_account(k).is_none_or(|a| a.lamports == 0)
    }

    /// Owner re-delegates the token account to `who` (a real SPL approve).
    pub fn approve_to(&mut self, s: &Scn, who: &Pubkey, amount: u64) {
        let dec = self.svm.get_account(&s.mint).unwrap().data[44];
        let ix = token_2022::spl_token_2022::instruction::approve_checked(
            &s.base_prog, &s.ta, &s.mint, who, &self.owner.pubkey(), &[], amount, dec,
        )
        .unwrap();
        let o = self.owner.insecure_clone();
        self.send(&[ix], &o).unwrap();
    }

    pub fn set_amount(&mut self, k: &Pubkey, amount: u64) {
        let mut a = self.svm.get_account(k).unwrap();
        a.data[64..72].copy_from_slice(&amount.to_le_bytes());
        self.svm.set_account(*k, a).unwrap();
    }
}

pub fn read_guard(e: &Env, s: &Scn) -> Guard {
    let d = e.svm.get_account(&e.guard_pda(&s.mint)).unwrap().data;
    Guard::try_deserialize(&mut d.as_slice()).unwrap()
}

/// A funded keypair that has no role in the program.
pub fn stranger(e: &mut Env) -> Keypair {
    let k = Keypair::new();
    e.svm.airdrop(&k.pubkey(), 1_000_000_000).unwrap();
    k
}

pub fn rejected(r: TransactionResult, code: &str) {
    let logs = r.expect_err("must fail").meta.logs.join("\n");
    assert!(logs.contains(code), "expected {code}, got:\n{logs}");
}

// ---- dumped mainnet pools -------------------------------------------------------------------------------

pub const D_POOL: &str = "vXARcpVd5D4H1M6c7LhXSebdQiUiAehnftD7wcBpoKE";
pub const D_VAULT_A: &str = "E16irG4cd6HPh2WLSgrnSYd8cHyLMLi1Mr8xjceDmEHR";
pub const D_VAULT_B: &str = "AJWW5RUqYtHdmSQFaizZxDzxvqnCAEns8jxrt1F5ucD6";
pub const D_MINT_B: &str = "GGVXig6dBc1neZKVzcVqF5zNuFJi43edE3bchtmux6Dn";
pub const D_POOL_AUTH: &str = "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC";
pub const P_POOL: &str = "4VEgaVWbw6eXqWAVpnsCe5saxosMz2UZSPuQcMShXCxQ";
pub const P_MINT: &str = "Hhyyw6WLsDPzxfSVohAW7TL88p7DJCv75eU2Bb8hBVxg";
pub const P_VAULT_BASE: &str = "26xwt94RM5w5nf4s9KeXc71Gz66MUvsg22K1TUQxXprK";
pub const P_VAULT_QUOTE: &str = "9CsTF3seeMT749kgkjgmGqhxhUJmHCvMSFF8vTNWg9Nd";
pub const P_PROTOCOL_FEE_ATA: &str = "3bDoPPEaDWRk1mSt4SCq5gS5gygjKVu35uxqisha1m8k";
pub const P_CREATOR_VAULT_ATA: &str = "8pEPfRCRnGAepnXQV5cf77YfZLyY2byZi1hu9TtiNMTe";
pub const P_EXTRA_OWNER: &str = "9M4giFFMxmFGXtc3feFzRai56WbBqehoSeRE5GK7gf7"; // account #22 of `sell`, derivation open
pub const P_EXTRA_ATA: &str = "GAFuhgcd328SkkBYHpfadzmef9hTGAFRCi9QoCnsZQug"; // #23

/// A guarded Token-2022 `BURN` token on the dumped DAMM v2 pool (wSOL = token A, base = token B).
pub fn damm_scn(e: &mut Env, balance: u64) -> Scn {
    e.load_dumps();
    e.load_dex();
    let mint = pk(D_MINT_B);
    let o = e.owner.pubkey();
    let ta = associated_token::get_associated_token_address_with_program_id(&o, &mint, &token_2022::ID);
    put(&mut e.svm, ta, token_2022::ID, token_acc_data(&mint, &o, balance));
    Scn {
        mint,
        base_prog: token_2022::ID,
        ta,
        pool: pk(D_POOL),
        quote_mint: WSOL,
        quote_prog: token::ID,
        base_vault: pk(D_VAULT_B),
        quote_vault: pk(D_VAULT_A),
        dex: DAMM,
        extra: vec![
            (pk(D_POOL_AUTH), false),
            (Pubkey::find_program_address(&[b"__event_authority"], &DAMM).0, false),
        ],
    }
}

/// A guarded Token-2022 pump.fun token on the dumped PumpSwap pool (quote = wSOL).
pub fn pump_scn(e: &mut Env, balance: u64) -> Scn {
    e.load_dumps();
    e.load_dex();
    let mint = pk(P_MINT);
    let o = e.owner.pubkey();
    let ta = associated_token::get_associated_token_address_with_program_id(&o, &mint, &token_2022::ID);
    put(&mut e.svm, ta, token_2022::ID, token_acc_data(&mint, &o, balance));
    Scn {
        mint,
        base_prog: token_2022::ID,
        ta,
        pool: pk(P_POOL),
        quote_mint: WSOL,
        quote_prog: token::ID,
        base_vault: pk(P_VAULT_BASE),
        quote_vault: pk(P_VAULT_QUOTE),
        dex: PUMP,
        extra: vec![
            (pk("ADyA8hdefvWN2dbGGWFotbzWxrAvLW83WG6QCVXvJKqw"), false), // global_config
            (pk("EAN7utdjyxhKVaqA69DRyxW5ffBhnidRZfifmfhwUgPm"), false), // protocol_fee_recipient
            (pk(P_PROTOCOL_FEE_ATA), true),
            (pk("GS4CU59F31iL7aR2Q8zVS8DRrcRnXX1yjQ66TqNVQnaR"), false), // event_authority
            (pk(P_CREATOR_VAULT_ATA), true),
            (pk("6Dv2J9ZzhxkVmpLSYjLjM61qJwsnrbfPuQ2uPCsAnCME"), false), // coin_creator_vault_authority
            (pk("5PHirr8joyTMp9JMm6nW7hNDVyEYdkzDqazxPD7RaTjx"), false), // fee_config
            (PFEE, false),
            (Pubkey::find_program_address(&[b"pool-v2", mint.as_ref()], &PUMP).0, false),
            (pk(P_EXTRA_OWNER), false),
            (pk(P_EXTRA_ATA), true),
        ],
    }
}

/// Arms with a floor far below the dumped price (about 1e-4 quote atoms per base atom).
pub fn arm_cheap(e: &mut Env, s: &Scn, amount: u64) {
    let p = ArmParams { floor_q64: (1u128 << 64) / 10_000, stage_b_enabled: true, b_trigger_bps: 3000, protected_amount: amount };
    e.init_config(false).unwrap();
    e.arm_with(s, s.quote_vault, p).unwrap_or_else(|f| panic!("arm: {:?}\n{}", f.err, f.meta.logs.join("\n")));
}
