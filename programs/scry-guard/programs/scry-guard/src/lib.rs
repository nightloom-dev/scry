use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    approve_checked, revoke,
    spl_token_2022::extension::{
        transfer_fee::TransferFeeConfig, BaseStateWithExtensions, ExtensionType,
        StateWithExtensions,
    },
    spl_token_2022::state::Mint as RawMint,
    ApproveChecked, Mint, Revoke, TokenAccount, TokenInterface,
};

declare_id!("EZuZWTMjKjnWLRbKCUHMQRSgzppLVWhxAA2SXBKP3jkj");

pub const PUMPSWAP: Pubkey = pubkey!("pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA");
pub const DAMM_V2: Pubkey = pubkey!("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");

#[program]
pub mod scry_guard {
    use super::*;

    // ponytail: first caller becomes admin; the real deploy must call this right after the upgrade.
    pub fn init_config(ctx: Context<InitConfig>, p: ConfigParams) -> Result<()> {
        require!(p.exec_fee_bps <= 10_000, GuardError::BadFee);
        *ctx.accounts.config = Config {
            admin: ctx.accounts.admin.key(),
            keepers: p.keepers,
            paused: p.paused,
            allowed_quote_mints: p.allowed_quote_mints,
            exec_fee_bps: p.exec_fee_bps,
            treasury: p.treasury,
            bump: ctx.bumps.config,
        };
        Ok(())
    }

    pub fn set_config(ctx: Context<SetConfig>, p: ConfigParams) -> Result<()> {
        require!(p.exec_fee_bps <= 10_000, GuardError::BadFee);
        let c = &mut ctx.accounts.config;
        c.keepers = p.keepers;
        c.paused = p.paused;
        c.allowed_quote_mints = p.allowed_quote_mints;
        c.exec_fee_bps = p.exec_fee_bps;
        c.treasury = p.treasury;
        Ok(())
    }

    pub fn arm(ctx: Context<Arm>, p: ArmParams) -> Result<()> {
        let a = &ctx.accounts;
        require!(
            a.config.allowed_quote_mints.contains(&a.quote_mint.key()),
            GuardError::QuoteMintNotAllowed
        );
        let dex_program = match p.dex {
            1 => PUMPSWAP,
            2 => DAMM_V2,
            _ => return err!(GuardError::BadDex),
        };
        require_keys_eq!(*a.pool.owner, dex_program, GuardError::BadPool);
        // ponytail: scry-0ow.40 must deserialize the pool state (layouts from spike scry-2ez.15) and check
        // base mint == `mint`, quote mint == `quote_mint`, quote_vault == the pool's vault, and derive base_is_a.
        require_keys_eq!(a.quote_vault.mint, a.quote_mint.key(), GuardError::BadPool);
        require!(p.protected_amount > 0, GuardError::ZeroAmount);
        require!(
            p.floor_q64 > 0 && (!p.stage_b_enabled || (1..10_000).contains(&p.b_trigger_bps)),
            GuardError::BadParams
        );
        check_mint_extensions(&a.mint.to_account_info())?;
        check_mint_extensions(&a.quote_mint.to_account_info())?;

        let now = Clock::get()?.unix_timestamp;
        let g = Guard {
            version: 1,
            bump: ctx.bumps.guard,
            owner: a.owner.key(),
            mint: a.mint.key(),
            token_account: a.token_account.key(),
            pool: a.pool.key(),
            dex: p.dex,
            quote_mint: a.quote_mint.key(),
            base_is_a: p.base_is_a,
            floor_q64: p.floor_q64,
            stage_b_enabled: p.stage_b_enabled,
            b_trigger_bps: p.b_trigger_bps,
            reference_quote_reserve: a.quote_vault.amount,
            protected_amount: p.protected_amount,
            armed_at: now,
            updated_at: now,
        };
        *ctx.accounts.guard = g;
        let a = &ctx.accounts;
        approve_checked(
            CpiContext::new(
                a.token_program.key(),
                ApproveChecked {
                    to: a.token_account.to_account_info(),
                    mint: a.mint.to_account_info(),
                    delegate: ctx.accounts.guard.to_account_info(),
                    authority: a.owner.to_account_info(),
                },
            ),
            p.protected_amount,
            a.mint.decimals,
        )?;
        emit!(GuardArmed {
            owner: a.owner.key(),
            mint: a.mint.key(),
            pool: a.pool.key(),
            protected_amount: p.protected_amount,
        });
        Ok(())
    }

    // Deliberately ignores `config.paused` (I8).
    pub fn cancel(ctx: Context<Cancel>) -> Result<()> {
        let a = &ctx.accounts;
        revoke(CpiContext::new(
            a.token_program.key(),
            Revoke {
                source: a.token_account.to_account_info(),
                authority: a.owner.to_account_info(),
            },
        ))?;
        emit!(GuardCancelled { owner: a.owner.key(), mint: a.guard.mint });
        Ok(())
    }
}

/// Rejects Token-2022 mint extensions that let a third party move or freeze the tokens.
fn check_mint_extensions(mint: &AccountInfo) -> Result<()> {
    if *mint.owner == anchor_spl::token::ID {
        return Ok(());
    }
    let data = mint.try_borrow_data()?;
    let m = StateWithExtensions::<RawMint>::unpack(&data)?;
    for e in m.get_extension_types()? {
        match e {
            ExtensionType::PermanentDelegate
            | ExtensionType::TransferHook
            | ExtensionType::Pausable
            | ExtensionType::NonTransferable => return err!(GuardError::DangerousExtension),
            _ => {}
        }
    }
    if let Ok(f) = m.get_extension::<TransferFeeConfig>() {
        let (o, n) = (&f.older_transfer_fee, &f.newer_transfer_fee);
        require!(
            u16::from(o.transfer_fee_basis_points) == 0
                && u16::from(n.transfer_fee_basis_points) == 0,
            GuardError::DangerousExtension
        );
    }
    Ok(())
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ConfigParams {
    pub keepers: [Pubkey; 2],
    pub paused: bool,
    pub allowed_quote_mints: [Pubkey; 2],
    pub exec_fee_bps: u16,
    pub treasury: Pubkey,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ArmParams {
    pub dex: u8,
    pub base_is_a: bool,
    pub floor_q64: u128,
    pub stage_b_enabled: bool,
    pub b_trigger_bps: u16,
    pub protected_amount: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub keepers: [Pubkey; 2],
    pub paused: bool,
    pub allowed_quote_mints: [Pubkey; 2],
    pub exec_fee_bps: u16,
    pub treasury: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Guard {
    pub version: u8,
    pub bump: u8,
    pub owner: Pubkey,
    pub mint: Pubkey,
    pub token_account: Pubkey,
    pub pool: Pubkey,
    pub dex: u8,
    pub quote_mint: Pubkey,
    pub base_is_a: bool,
    pub floor_q64: u128,
    pub stage_b_enabled: bool,
    pub b_trigger_bps: u16,
    pub reference_quote_reserve: u64,
    pub protected_amount: u64,
    pub armed_at: i64,
    pub updated_at: i64,
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetConfig<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin @ GuardError::NotAdmin)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct Arm<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init, payer = owner, space = 8 + Guard::INIT_SPACE,
        seeds = [b"guard", owner.key().as_ref(), mint.key().as_ref()], bump
    )]
    pub guard: Account<'info, Guard>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = owner, token::token_program = token_program)]
    pub token_account: InterfaceAccount<'info, TokenAccount>,
    pub quote_mint: InterfaceAccount<'info, Mint>,
    /// CHECK: owner is checked against the hard-coded DEX program ids in `arm`.
    pub pool: UncheckedAccount<'info>,
    pub quote_vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Cancel<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut, close = owner, has_one = owner, has_one = token_account,
        seeds = [b"guard", owner.key().as_ref(), guard.mint.as_ref()], bump = guard.bump
    )]
    pub guard: Account<'info, Guard>,
    #[account(mut)]
    pub token_account: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[event]
pub struct GuardArmed {
    pub owner: Pubkey,
    pub mint: Pubkey,
    pub pool: Pubkey,
    pub protected_amount: u64,
}

#[event]
pub struct GuardCancelled {
    pub owner: Pubkey,
    pub mint: Pubkey,
}

#[error_code]
pub enum GuardError {
    NotAdmin,
    BadFee,
    QuoteMintNotAllowed,
    BadDex,
    BadPool,
    ZeroAmount,
    BadParams,
    DangerousExtension,
}
