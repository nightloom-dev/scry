//! Pool-state parsing and the DEX CPIs of `execute` (SPEC 6.4 steps 5-6). Layouts and account orders come
//! from spike S5 (docs/spikes/S5.md): offsets are absolute, including the 8-byte Anchor discriminator.
use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address_with_program_id;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
};

use crate::GuardError;

pub const PUMPSWAP: Pubkey = pubkey!("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
pub const DAMM_V2: Pubkey = pubkey!("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
pub const PUMP_FEE: Pubkey = pubkey!("pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ");
const DAMM_POOL_AUTHORITY: Pubkey = pubkey!("HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC");

/// `sha256("account:Pool")[..8]`: both DAMM v2 and PumpSwap name their pool account `Pool`.
pub const POOL_DISC: [u8; 8] = [241, 154, 109, 4, 17, 177, 109, 188];
const DAMM_SWAP2: [u8; 8] = [65, 75, 63, 76, 235, 91, 91, 136];
const PUMP_SELL: [u8; 8] = [51, 230, 133, 164, 1, 127, 131, 173];

pub const DEX_PUMPSWAP: u8 = 1;
pub const DEX_DAMM_V2: u8 = 2;

/// What `arm` and `execute` need to know about a pool; read from the pool account itself.
pub struct PoolView {
    pub dex: u8,
    pub base_is_a: bool,
    pub vault_base: Pubkey,
    pub vault_quote: Pubkey,
    pub quote_mint: Pubkey,
}

fn key_at(d: &[u8], at: usize) -> Pubkey {
    Pubkey::try_from(&d[at..at + 32]).unwrap()
}

/// Reads the pool and checks it against `base_mint`. The DEX is derived from the account owner.
pub fn read_pool(pool: &AccountInfo, base_mint: &Pubkey) -> Result<PoolView> {
    let d = pool.try_borrow_data()?;
    require!(d.len() >= 8 && d[..8] == POOL_DISC, GuardError::BadPool);
    if *pool.owner == DAMM_V2 {
        require!(d.len() >= 296, GuardError::BadPool);
        let (a, b) = (key_at(&d, 168), key_at(&d, 200));
        let (va, vb) = (key_at(&d, 232), key_at(&d, 264));
        let base_is_a = if a == *base_mint {
            true
        } else if b == *base_mint {
            false
        } else {
            return err!(GuardError::BadPool);
        };
        let (quote_mint, vault_base, vault_quote) = if base_is_a { (b, va, vb) } else { (a, vb, va) };
        Ok(PoolView { dex: DEX_DAMM_V2, base_is_a, vault_base, vault_quote, quote_mint })
    } else if *pool.owner == PUMPSWAP {
        require!(d.len() >= 203, GuardError::BadPool);
        require!(key_at(&d, 43) == *base_mint, GuardError::BadPool);
        Ok(PoolView {
            dex: DEX_PUMPSWAP,
            base_is_a: false,
            vault_base: key_at(&d, 139),
            vault_quote: key_at(&d, 171),
            quote_mint: key_at(&d, 75),
        })
    } else {
        err!(GuardError::BadPool)
    }
}

/// Everything the DEX CPI needs from the outer instruction.
pub struct Swap<'a, 'info> {
    pub guard: &'a AccountInfo<'info>,
    pub pool: &'a AccountInfo<'info>,
    pub base_mint: &'a AccountInfo<'info>,
    pub quote_mint: &'a AccountInfo<'info>,
    pub temp_in: &'a AccountInfo<'info>,
    pub temp_quote: &'a AccountInfo<'info>,
    pub base_vault: &'a AccountInfo<'info>,
    pub quote_vault: &'a AccountInfo<'info>,
    pub base_program: &'a AccountInfo<'info>,
    pub quote_program: &'a AccountInfo<'info>,
    pub system_program: &'a AccountInfo<'info>,
    pub associated_token_program: &'a AccountInfo<'info>,
    pub dex_program: &'a AccountInfo<'info>,
    pub extra: &'a [AccountInfo<'info>],
    pub base_is_a: bool,
}

fn meta(i: &AccountInfo, writable: bool, signer: bool) -> AccountMeta {
    AccountMeta { pubkey: i.key(), is_signer: signer, is_writable: writable }
}

fn expect(i: &AccountInfo, key: &Pubkey) -> Result<()> {
    require_keys_eq!(i.key(), *key, GuardError::BadAccounts);
    Ok(())
}

/// DAMM v2 `swap2` ExactIn. `extra` = [pool_authority, event_authority]; everything else is derived from
/// the Guard and the verified pool state, so the keeper picks nothing.
pub fn damm_swap<'info>(s: &Swap<'_, 'info>, amount: u64, min_out: u64, seeds: &[&[u8]]) -> Result<()> {
    require!(s.extra.len() == 2, GuardError::BadAccounts);
    let (auth, event) = (&s.extra[0], &s.extra[1]);
    expect(auth, &DAMM_POOL_AUTHORITY)?;
    expect(event, &Pubkey::find_program_address(&[b"__event_authority"], &DAMM_V2).0)?;
    let mut data = DAMM_SWAP2.to_vec();
    data.extend_from_slice(&amount.to_le_bytes());
    data.extend_from_slice(&min_out.to_le_bytes());
    data.push(0); // SwapMode::ExactIn
    let (va, vb, ma, mb, pa, pb) = if s.base_is_a {
        (s.base_vault, s.quote_vault, s.base_mint, s.quote_mint, s.base_program, s.quote_program)
    } else {
        (s.quote_vault, s.base_vault, s.quote_mint, s.base_mint, s.quote_program, s.base_program)
    };
    let metas = vec![
        meta(auth, false, false),
        meta(s.pool, true, false),
        meta(s.temp_in, true, false),
        meta(s.temp_quote, true, false),
        meta(va, true, false),
        meta(vb, true, false),
        meta(ma, false, false),
        meta(mb, false, false),
        meta(s.guard, false, true),
        meta(pa, false, false),
        meta(pb, false, false),
        meta(s.dex_program, false, false), // referral_token_account: None
        meta(event, false, false),
        meta(s.dex_program, false, false),
    ];
    let infos = [
        auth.clone(), s.pool.clone(), s.temp_in.clone(), s.temp_quote.clone(), va.clone(), vb.clone(),
        ma.clone(), mb.clone(), s.guard.clone(), pa.clone(), pb.clone(), event.clone(), s.dex_program.clone(),
    ];
    let ix = Instruction { program_id: DAMM_V2, accounts: metas, data };
    invoke_signed(&ix, &infos, &[seeds])?;
    Ok(())
}

/// PumpSwap `sell`. `extra` (11 accounts, the DEX validates the fee ones itself; the guard checks only what
/// it can derive): global_config, protocol_fee_recipient, its wSOL ATA, event_authority, coin_creator_vault_ata,
/// coin_creator_vault_authority, fee_config, fee_program, pool-v2 PDA, fee-program account #22, its wSOL ATA #23.
pub fn pump_sell<'info>(s: &Swap<'_, 'info>, amount: u64, min_out: u64, seeds: &[&[u8]]) -> Result<()> {
    require!(s.extra.len() == 11, GuardError::BadAccounts);
    let x = s.extra;
    expect(&x[2], &get_associated_token_address_with_program_id(&x[1].key(), &s.quote_mint.key(), &s.quote_program.key()))?;
    expect(&x[3], &Pubkey::find_program_address(&[b"__event_authority"], &PUMPSWAP).0)?;
    expect(&x[7], &PUMP_FEE)?;
    expect(&x[8], &Pubkey::find_program_address(&[b"pool-v2", s.base_mint.key().as_ref()], &PUMPSWAP).0)?;
    let mut data = PUMP_SELL.to_vec();
    data.extend_from_slice(&amount.to_le_bytes());
    data.extend_from_slice(&min_out.to_le_bytes());
    let metas = vec![
        meta(s.pool, true, false),
        meta(s.guard, true, true),
        meta(&x[0], false, false),
        meta(s.base_mint, false, false),
        meta(s.quote_mint, false, false),
        meta(s.temp_in, true, false),
        meta(s.temp_quote, true, false),
        meta(s.base_vault, true, false),
        meta(s.quote_vault, true, false),
        meta(&x[1], false, false),
        meta(&x[2], true, false),
        meta(s.base_program, false, false),
        meta(s.quote_program, false, false),
        meta(s.system_program, false, false),
        meta(s.associated_token_program, false, false),
        meta(&x[3], false, false),
        meta(s.dex_program, false, false),
        meta(&x[4], true, false),
        meta(&x[5], false, false),
        meta(&x[6], false, false),
        meta(&x[7], false, false),
        meta(&x[8], false, false),
        meta(&x[9], false, false),
        meta(&x[10], true, false),
    ];
    let mut infos = vec![
        s.pool.clone(), s.guard.clone(), s.base_mint.clone(), s.quote_mint.clone(), s.temp_in.clone(),
        s.temp_quote.clone(), s.base_vault.clone(), s.quote_vault.clone(), s.base_program.clone(),
        s.quote_program.clone(), s.system_program.clone(), s.associated_token_program.clone(),
        s.dex_program.clone(),
    ];
    infos.extend(x.iter().cloned());
    let ix = Instruction { program_id: PUMPSWAP, accounts: metas, data };
    invoke_signed(&ix, &infos, &[seeds])?;
    Ok(())
}
