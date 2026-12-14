use anchor_lang::prelude::*;
use anchor_spl::associated_token::{
    create_idempotent, get_associated_token_address_with_program_id, AssociatedToken, Create,
};
use anchor_spl::token_interface::{
    approve_checked,
    close_account, revoke, transfer_checked,
    spl_token_2022::extension::{
        default_account_state::DefaultAccountState, transfer_fee::TransferFeeConfig, BaseStateWithExtensions, ExtensionType,
        StateWithExtensions,
    },
    spl_token_2022::state::{AccountState, Mint as RawMint},
    ApproveChecked, CloseAccount, Mint, Revoke, TokenAccount, TokenInterface, TransferChecked,
};

pub mod dex;
pub use dex::{DAMM_V2, PUMPSWAP};

declare_id!("ACv6JJUf7vA3busnsjSJcbmzvHrSW1QdkcTCrBpML4Ac");

/// Upper bound of `exec_fee_bps` (1%): a bad config can never take the proceeds.
pub const MAX_EXEC_FEE_BPS: u16 = 100;

const WSOL: Pubkey = anchor_spl::token::spl_token::native_mint::ID;

#[program]
pub mod scry_guard {
    use super::*;

    /// Creates the Config. Callable once (the PDA is created here) and only by the program's upgrade
    /// authority, which becomes the admin. Rejects an `exec_fee_bps` above `MAX_EXEC_FEE_BPS`.
    pub fn init_config(ctx: Context<InitConfig>, p: ConfigParams) -> Result<()> {
        require!(p.exec_fee_bps <= MAX_EXEC_FEE_BPS, GuardError::FeeTooHigh);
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

    /// Replaces keepers, pause flag, allowed quote mints, fee and treasury. Admin only; the admin itself
    /// cannot be changed. Rejects an `exec_fee_bps` above `MAX_EXEC_FEE_BPS`.
    pub fn set_config(ctx: Context<SetConfig>, p: ConfigParams) -> Result<()> {
        require!(p.exec_fee_bps <= MAX_EXEC_FEE_BPS, GuardError::FeeTooHigh);
        let c = &mut ctx.accounts.config;
        c.keepers = p.keepers;
        c.paused = p.paused;
        c.allowed_quote_mints = p.allowed_quote_mints;
        c.exec_fee_bps = p.exec_fee_bps;
        c.treasury = p.treasury;
        Ok(())
    }

    /// Creates the owner's Guard for one token and delegates `protected_amount` of the owner's ATA to the
    /// Guard PDA. The pool must belong to PumpSwap or DAMM v2, hold `mint` as its base and an allowed quote
    /// mint as its quote, and both mints must pass the Token-2022 extension check. The reference quote
    /// reserve for Stage B is the vault balance at this moment. Works while the program is paused.
    pub fn arm(ctx: Context<Arm>, p: ArmParams) -> Result<()> {
        let a = &ctx.accounts;
        require!(
            a.config.allowed_quote_mints.contains(&a.quote_mint.key()),
            GuardError::QuoteMintNotAllowed
        );
        let pool = dex::read_pool(&a.pool.to_account_info(), &a.mint.key())?;
        require_keys_eq!(pool.quote_mint, a.quote_mint.key(), GuardError::BadPool);
        require_keys_eq!(pool.vault_quote, a.quote_vault.key(), GuardError::BadPool);
        require_keys_eq!(a.quote_vault.mint, a.quote_mint.key(), GuardError::BadPool);
        check_thresholds(p.floor_q64, p.stage_b_enabled, p.b_trigger_bps, p.protected_amount)?;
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
            dex: pool.dex,
            quote_mint: a.quote_mint.key(),
            base_is_a: pool.base_is_a,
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
        approve(a.token_program.key(), &a.token_account, &a.mint, &a.guard.to_account_info(), &a.owner, p.protected_amount)?;
        emit!(GuardArmed {
            owner: a.owner.key(),
            mint: a.mint.key(),
            pool: a.pool.key(),
            protected_amount: p.protected_amount,
        });
        Ok(())
    }

    /// Replaces the floor, the Stage B settings and the protected amount, and delegates the new amount.
    /// Owner only; the pool and the mint stay as armed.
    pub fn update(ctx: Context<Update>, p: UpdateParams) -> Result<()> {
        check_thresholds(p.floor_q64, p.stage_b_enabled, p.b_trigger_bps, p.protected_amount)?;
        let g = &mut ctx.accounts.guard;
        g.floor_q64 = p.floor_q64;
        g.stage_b_enabled = p.stage_b_enabled;
        g.b_trigger_bps = p.b_trigger_bps;
        g.protected_amount = p.protected_amount;
        g.updated_at = Clock::get()?.unix_timestamp;
        let a = &ctx.accounts;
        approve(a.token_program.key(), &a.token_account, &a.mint, &a.guard.to_account_info(), &a.owner, p.protected_amount)?;
        emit!(GuardUpdated {
            owner: a.owner.key(),
            mint: a.mint.key(),
            protected_amount: p.protected_amount,
        });
        Ok(())
    }

    /// Closes the Guard and returns its rent to the owner. Owner only. Deliberately ignores `config.paused`,
    /// so the owner can always leave. Revokes only a delegation that is still the Guard's, so a delegate
    /// the owner set later for someone else survives.
    pub fn cancel(ctx: Context<Cancel>) -> Result<()> {
        let a = &ctx.accounts;
        // A closed, foreign or frozen token account has nothing to revoke (a frozen one refuses `revoke`):
        // the Guard still closes. A delegation left on a frozen account is harmless: with the Guard account
        // gone `execute` has no state to run on, and the PDA only signs inside this program.
        if let Some(t) = token_view(&a.token_account.to_account_info()) {
            if t.delegate == Some(a.guard.key()) && !t.frozen {
                revoke(CpiContext::new(
                    a.token_program.key(),
                    Revoke { source: a.token_account.to_account_info(), authority: a.owner.to_account_info() },
                ))?;
            }
        }
        emit!(GuardCancelled { owner: a.owner.key(), mint: a.guard.mint });
        Ok(())
    }

    /// `reference = max(reference, quote vault balance)`, signed by the Guard owner. Only the owner can call
    /// it: an instantaneous vault balance can be inflated atomically (buy, refresh, sell back) to open Stage B.
    pub fn refresh_reference(ctx: Context<RefreshReference>) -> Result<()> {
        let a = &ctx.accounts;
        let pool = dex::read_pool(&a.pool.to_account_info(), &a.guard.mint)?;
        require_keys_eq!(pool.vault_quote, a.quote_vault.key(), GuardError::BadPool);
        let g = &mut ctx.accounts.guard;
        g.reference_quote_reserve = g.reference_quote_reserve.max(ctx.accounts.quote_vault.amount);
        Ok(())
    }

    /// Closes a Guard that can no longer execute and returns its rent to the owner. Callable by the owner
    /// or a keeper. Fails with `NotStale` while the token account is open, delegated to the Guard, with a
    /// delegated amount above zero and a balance above zero. A freeze does not make a Guard stale.
    pub fn close_stale(ctx: Context<CloseStale>) -> Result<()> {
        let a = &ctx.accounts;
        let s = a.signer.key();
        require!(s == a.guard.owner || a.config.keepers.contains(&s), GuardError::NotKeeper);
        let live = token_view(&a.token_account.to_account_info())
            .is_some_and(|t| t.delegate == Some(a.guard.key()) && t.delegated > 0 && t.amount > 0);
        require!(!live, GuardError::NotStale);
        emit!(GuardCancelled { owner: a.guard.owner, mint: a.guard.mint });
        Ok(())
    }

    /// Sells the delegated tokens through the Guard's DEX, pays the owner (minus the fee to the treasury),
    /// closes the temporary accounts and closes the Guard. Keeper only; blocked while paused.
    /// `Stage::A` sells at or above the floor. `Stage::B` needs the Stage B condition on the quote reserve
    /// and uses the keeper's `min_out_b` as the minimum output. The keeper pays the rent of the two temporary
    /// accounts and gets it back, except that a wSOL quote account closes into the owner. It also pays, without
    /// refund, the rent of the owner's quote ATA and the treasury ATA if they do not exist yet.
    pub fn execute<'info>(ctx: Context<'info, Execute<'info>>, stage: Stage, min_out_b: u64) -> Result<()> {
        let a = &ctx.accounts;
        let (g, guard_key) = (&a.guard, a.guard.key());
        require!(delegate_is(&a.token_account, &guard_key), GuardError::DelegateMismatch);
        let amount = a.token_account.amount.min(a.token_account.delegated_amount);
        require!(amount > 0, GuardError::NothingToSell);

        // The pool, vaults, mints and programs all come from the Guard and the pool's own state.
        let pool = dex::read_pool(&a.pool.to_account_info(), &g.mint)?;
        require!(pool.dex == g.dex && pool.base_is_a == g.base_is_a, GuardError::BadPool);
        require_keys_eq!(pool.quote_mint, g.quote_mint, GuardError::BadPool);
        require_keys_eq!(pool.vault_base, a.base_vault.key(), GuardError::BadPool);
        require_keys_eq!(pool.vault_quote, a.quote_vault.key(), GuardError::BadPool);
        let dex_id = if g.dex == dex::DEX_DAMM_V2 { DAMM_V2 } else { PUMPSWAP };
        require_keys_eq!(a.dex_program.key(), dex_id, GuardError::BadDex);
        // the guard signs the CPIs: only the real token programs may receive that signature
        require_keys_eq!(*a.mint.to_account_info().owner, a.base_program.key(), GuardError::BadAccounts);
        require_keys_eq!(*a.quote_mint.to_account_info().owner, a.quote_program.key(), GuardError::BadAccounts);
        let native = g.quote_mint == WSOL;
        require!(!native || a.quote_program.key() == anchor_spl::token::ID, GuardError::BadAccounts);
        let ata = |w: &Pubkey, m: &Pubkey, p: &Pubkey| get_associated_token_address_with_program_id(w, m, p);
        require_keys_eq!(a.temp_in.key(), ata(&guard_key, &g.mint, &a.base_program.key()), GuardError::BadAccounts);
        require_keys_eq!(a.temp_quote.key(), ata(&guard_key, &g.quote_mint, &a.quote_program.key()), GuardError::BadAccounts);
        for x in ctx.remaining_accounts {
            let k = x.key();
            require!(
                k != guard_key && k != g.owner && k != g.token_account && k != a.temp_in.key()
                    && k != a.temp_quote.key() && k != a.keeper.key() && k != a.config.key(),
                GuardError::BadAccounts
            );
        }

        // minimum output: the floor for Stage A, the keeper's value for Stage B once the reserve condition holds
        let min_out = match stage {
            Stage::A => {
                let v = (amount as u128).checked_mul(g.floor_q64).ok_or(GuardError::MathOverflow)? >> 64;
                u64::try_from(v).map_err(|_| GuardError::MathOverflow)?.max(1)
            }
            Stage::B => {
                require!(g.stage_b_enabled, GuardError::StageBNotTriggered);
                let lhs = (a.quote_vault.amount as u128) * 10_000;
                let rhs = (g.reference_quote_reserve as u128) * (10_000 - g.b_trigger_bps as u128);
                require!(lhs <= rhs, GuardError::StageBNotTriggered);
                min_out_b.max(1)
            }
        };

        let (owner_k, mint_k, bump) = (g.owner, g.mint, [g.bump]);
        let seeds: &[&[u8]] = &[b"guard", owner_k.as_ref(), mint_k.as_ref(), &bump];
        let guard_ai = a.guard.to_account_info();
        let keeper_ai = a.keeper.to_account_info();

        // temporary accounts owned by the Guard PDA, rent paid by the keeper
        for (acc, mint, prog) in [
            (&a.temp_in, a.mint.to_account_info(), &a.base_program),
            (&a.temp_quote, a.quote_mint.to_account_info(), &a.quote_program),
        ] {
            create_idempotent(CpiContext::new(
                a.associated_token_program.key(),
                Create {
                    payer: keeper_ai.clone(),
                    associated_token: acc.to_account_info(),
                    authority: guard_ai.clone(),
                    mint,
                    system_program: a.system_program.to_account_info(),
                    token_program: prog.to_account_info(),
                },
            ))?;
        }
        let quote_before = token_amount(&a.temp_quote.to_account_info())?;

        // owner's tokens -> temp_in; the Guard acts as the SPL delegate, so only this mint moves out of this account
        transfer_checked(
            CpiContext::new_with_signer(
                a.base_program.key(),
                TransferChecked {
                    from: a.token_account.to_account_info(),
                    mint: a.mint.to_account_info(),
                    to: a.temp_in.to_account_info(),
                    authority: guard_ai.clone(),
                },
                &[seeds],
            ),
            amount,
            a.mint.decimals,
        )?;

        // the DEX swap, the Guard PDA is the user
        let s = dex::Swap {
            guard: &guard_ai,
            pool: &a.pool.to_account_info(),
            base_mint: &a.mint.to_account_info(),
            quote_mint: &a.quote_mint.to_account_info(),
            temp_in: &a.temp_in.to_account_info(),
            temp_quote: &a.temp_quote.to_account_info(),
            base_vault: &a.base_vault.to_account_info(),
            quote_vault: &a.quote_vault.to_account_info(),
            base_program: &a.base_program.to_account_info(),
            quote_program: &a.quote_program.to_account_info(),
            system_program: &a.system_program.to_account_info(),
            associated_token_program: &a.associated_token_program.to_account_info(),
            dex_program: &a.dex_program.to_account_info(),
            extra: ctx.remaining_accounts,
            base_is_a: g.base_is_a,
        };
        if g.dex == dex::DEX_DAMM_V2 {
            dex::damm_swap(&s, amount, min_out, seeds)?;
        } else {
            dex::pump_sell(&s, amount, min_out, seeds)?;
        }

        // the output is measured, not trusted (a donation to temp_quote must not count)
        let out = token_amount(&a.temp_quote.to_account_info())?
            .checked_sub(quote_before)
            .ok_or(GuardError::MathOverflow)?;
        // Defence in depth: the DEX enforces `min_out` itself, so this cannot fire with the real DEX binaries.
        require!(out >= min_out, GuardError::SlippageExceeded);

        // anything left in temp_in (unsold rest or a donation) goes back to the owner's account, so a
        // dust transfer cannot block the close below
        let left = token_amount(&a.temp_in.to_account_info())?;
        if left > 0 {
            transfer_checked(
                CpiContext::new_with_signer(
                    a.base_program.key(),
                    TransferChecked {
                        from: a.temp_in.to_account_info(),
                        mint: a.mint.to_account_info(),
                        to: a.token_account.to_account_info(),
                        authority: guard_ai.clone(),
                    },
                    &[seeds],
                ),
                left,
                a.mint.decimals,
            )?;
        }

        // the fee goes to the treasury's ATA (created by the keeper)
        let fee = (out as u128 * a.config.exec_fee_bps as u128 / 10_000) as u64;
        if fee > 0 {
            let t = a.treasury_quote.as_ref().ok_or(GuardError::BadAccounts)?;
            require_keys_eq!(t.key(), ata(&a.config.treasury, &g.quote_mint, &a.quote_program.key()), GuardError::BadAccounts);
            create_idempotent(CpiContext::new(
                a.associated_token_program.key(),
                Create {
                    payer: keeper_ai.clone(),
                    associated_token: t.to_account_info(),
                    authority: a.treasury.to_account_info(),
                    mint: a.quote_mint.to_account_info(),
                    system_program: a.system_program.to_account_info(),
                    token_program: a.quote_program.to_account_info(),
                },
            ))?;
            transfer_checked(
                CpiContext::new_with_signer(
                    a.quote_program.key(),
                    TransferChecked {
                        from: a.temp_quote.to_account_info(),
                        mint: a.quote_mint.to_account_info(),
                        to: t.to_account_info(),
                        authority: guard_ai.clone(),
                    },
                    &[seeds],
                ),
                fee,
                a.quote_mint.decimals,
            )?;
        }

        // the proceeds go to guard.owner only
        let close_to = if native {
            // wSOL: closing pays the balance out as native SOL
            a.owner.to_account_info()
        } else {
            let o = a.owner_quote.as_ref().ok_or(GuardError::BadAccounts)?;
            require_keys_eq!(o.key(), ata(&g.owner, &g.quote_mint, &a.quote_program.key()), GuardError::BadAccounts);
            create_idempotent(CpiContext::new(
                a.associated_token_program.key(),
                Create {
                    payer: keeper_ai.clone(),
                    associated_token: o.to_account_info(),
                    authority: a.owner.to_account_info(),
                    mint: a.quote_mint.to_account_info(),
                    system_program: a.system_program.to_account_info(),
                    token_program: a.quote_program.to_account_info(),
                },
            ))?;
            let rest = token_amount(&a.temp_quote.to_account_info())?;
            transfer_checked(
                CpiContext::new_with_signer(
                    a.quote_program.key(),
                    TransferChecked {
                        from: a.temp_quote.to_account_info(),
                        mint: a.quote_mint.to_account_info(),
                        to: o.to_account_info(),
                        authority: guard_ai.clone(),
                    },
                    &[seeds],
                ),
                rest,
                a.quote_mint.decimals,
            )?;
            keeper_ai.clone()
        };
        close_account(CpiContext::new_with_signer(
            a.quote_program.key(),
            CloseAccount { account: a.temp_quote.to_account_info(), destination: close_to, authority: guard_ai.clone() },
            &[seeds],
        ))?;
        // temp_in rent back to the keeper; the Guard itself is closed by `close = owner`, so it executes once
        close_account(CpiContext::new_with_signer(
            a.base_program.key(),
            CloseAccount { account: a.temp_in.to_account_info(), destination: keeper_ai, authority: guard_ai },
            &[seeds],
        ))?;
        emit!(GuardExecuted {
            owner: owner_k,
            mint: mint_k,
            stage: stage as u8,
            amount_in: amount,
            amount_out: out - fee,
            fee,
            slot: Clock::get()?.slot,
        });
        Ok(())
    }
}

fn approve<'info>(
    token_program: Pubkey,
    token_account: &InterfaceAccount<'info, TokenAccount>,
    mint: &InterfaceAccount<'info, Mint>,
    guard: &AccountInfo<'info>,
    owner: &Signer<'info>,
    amount: u64,
) -> Result<()> {
    approve_checked(
        CpiContext::new(
            token_program,
            ApproveChecked {
                to: token_account.to_account_info(),
                mint: mint.to_account_info(),
                delegate: guard.clone(),
                authority: owner.to_account_info(),
            },
        ),
        amount,
        mint.decimals,
    )
}

/// Shared by `arm` and `update`.
fn check_thresholds(floor_q64: u128, stage_b: bool, b_bps: u16, amount: u64) -> Result<()> {
    require!(amount > 0, GuardError::ZeroAmount);
    require!(floor_q64 > 0 && (!stage_b || (1..10_000).contains(&b_bps)), GuardError::BadParams);
    Ok(())
}

struct TokenView {
    amount: u64,
    delegate: Option<Pubkey>,
    delegated: u64,
    frozen: bool,
}

/// A live, initialized token account of either token program; `None` for a closed account or anything else
/// (so a closed account counts as stale).
fn token_view(ai: &AccountInfo) -> Option<TokenView> {
    if *ai.owner != anchor_spl::token::ID && *ai.owner != anchor_spl::token_2022::ID {
        return None;
    }
    let d = ai.try_borrow_data().ok()?;
    let t = TokenAccount::try_deserialize(&mut &d[..]).ok()?;
    Some(TokenView {
        amount: t.amount,
        delegate: t.delegate.into(),
        delegated: t.delegated_amount,
        frozen: t.state == AccountState::Frozen,
    })
}

fn delegate_is(ta: &InterfaceAccount<TokenAccount>, key: &Pubkey) -> bool {
    Option::<Pubkey>::from(ta.delegate) == Some(*key)
}

/// `amount` of a token account of either token program (offset 64 in both layouts).
fn token_amount(ai: &AccountInfo) -> Result<u64> {
    let d = ai.try_borrow_data()?;
    require!(d.len() >= 72, GuardError::BadAccounts);
    Ok(u64::from_le_bytes(d[64..72].try_into().unwrap()))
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
    // a frozen-by-default mint would create the temporary input account frozen: every `execute` would fail
    if let Ok(d) = m.get_extension::<DefaultAccountState>() {
        require!(u8::from(d.state) != AccountState::Frozen as u8, GuardError::DangerousExtension);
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
    /// Keys allowed to call `execute` (and `close_stale`).
    pub keepers: [Pubkey; 2],
    /// Blocks `execute` while true; `arm`, `update` and `cancel` keep working.
    pub paused: bool,
    /// Quote mints a Guard may sell into.
    pub allowed_quote_mints: [Pubkey; 2],
    /// Fee on the proceeds in basis points, at most `MAX_EXEC_FEE_BPS`.
    pub exec_fee_bps: u16,
    /// Owner of the ATA that receives the fee.
    pub treasury: Pubkey,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ArmParams {
    /// Stage A floor: quote atoms per base atom as a Q64.64 number (price times 2^64). Must be above zero.
    pub floor_q64: u128,
    /// Allows Stage B.
    pub stage_b_enabled: bool,
    /// Stage B opens when the quote reserve has fallen by this many basis points from the reference.
    /// Must be between 1 and 9999 when Stage B is enabled.
    pub b_trigger_bps: u16,
    /// Amount delegated to the Guard PDA. Must be above zero.
    pub protected_amount: u64,
}

pub type UpdateParams = ArmParams;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum Stage {
    /// Sells at or above the floor.
    A,
    /// Sells after the quote reserve has dropped, at the keeper's minimum output.
    B,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    /// The upgrade authority that ran `init_config`; the only key that can call `set_config`.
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
    /// The protected token (the base of the pool).
    pub mint: Pubkey,
    /// The owner's ATA the tokens are sold from.
    pub token_account: Pubkey,
    pub pool: Pubkey,
    /// Which DEX the pool belongs to, read from the pool's owner program (1 = PumpSwap, 2 = DAMM v2).
    pub dex: u8,
    pub quote_mint: Pubkey,
    /// True when the base token is token A of the pool, read from the pool state.
    pub base_is_a: bool,
    /// Stage A floor, Q64.64 quote atoms per base atom.
    pub floor_q64: u128,
    pub stage_b_enabled: bool,
    pub b_trigger_bps: u16,
    /// Quote vault balance that Stage B compares against; set at `arm`, only raised by `refresh_reference`.
    pub reference_quote_reserve: u64,
    pub protected_amount: u64,
    /// Unix timestamp of `arm`.
    pub armed_at: i64,
    /// Unix timestamp of the last `arm` or `update`.
    pub updated_at: i64,
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ GuardError::NotAdmin)]
    pub program: Program<'info, crate::program::ScryGuard>,
    /// Only the program's upgrade authority may create the Config (and so become admin).
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ GuardError::NotAdmin)]
    pub program_data: Account<'info, ProgramData>,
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
    /// Must be the owner's ATA: it can be closed and recreated at the same address, a free-form account cannot.
    #[account(
        mut, token::mint = mint, token::authority = owner, token::token_program = token_program,
        address = get_associated_token_address_with_program_id(&owner.key(), &mint.key(), &token_program.key()) @ GuardError::NotAta
    )]
    pub token_account: InterfaceAccount<'info, TokenAccount>,
    pub quote_mint: InterfaceAccount<'info, Mint>,
    /// CHECK: `dex::read_pool` checks the owner program, the discriminator and the mints.
    pub pool: UncheckedAccount<'info>,
    pub quote_vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Update<'info> {
    pub owner: Signer<'info>,
    #[account(
        mut, has_one = owner, has_one = token_account, has_one = mint,
        seeds = [b"guard", owner.key().as_ref(), mint.key().as_ref()], bump = guard.bump
    )]
    pub guard: Account<'info, Guard>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::token_program = token_program)]
    pub token_account: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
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
    /// CHECK: key fixed by the Guard (`has_one`); may be closed, which `token_view` treats as stale.
    #[account(mut)]
    pub token_account: UncheckedAccount<'info>,
    #[account(
        constraint = *token_account.owner == anchor_lang::system_program::ID || *token_account.owner == token_program.key()
            @ GuardError::WrongTokenProgram
    )]
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct RefreshReference<'info> {
    pub owner: Signer<'info>,
    #[account(
        mut, has_one = owner, has_one = pool,
        seeds = [b"guard", owner.key().as_ref(), guard.mint.as_ref()], bump = guard.bump
    )]
    pub guard: Account<'info, Guard>,
    /// CHECK: key fixed by the Guard (`has_one`), state parsed by `dex::read_pool`.
    pub pool: UncheckedAccount<'info>,
    pub quote_vault: InterfaceAccount<'info, TokenAccount>,
}

#[derive(Accounts)]
pub struct CloseStale<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        mut, close = owner, has_one = owner, has_one = token_account,
        seeds = [b"guard", guard.owner.as_ref(), guard.mint.as_ref()], bump = guard.bump
    )]
    pub guard: Account<'info, Guard>,
    /// CHECK: receives the Guard rent; key fixed by the Guard (`has_one`).
    #[account(mut)]
    pub owner: UncheckedAccount<'info>,
    /// CHECK: key fixed by the Guard (`has_one`); may be closed, which `token_view` treats as stale.
    pub token_account: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Execute<'info> {
    #[account(mut, constraint = config.keepers.contains(&keeper.key()) @ GuardError::NotKeeper)]
    pub keeper: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, constraint = !config.paused @ GuardError::Paused)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        mut, close = owner,
        has_one = owner, has_one = mint, has_one = token_account, has_one = pool, has_one = quote_mint,
        seeds = [b"guard", guard.owner.as_ref(), guard.mint.as_ref()], bump = guard.bump
    )]
    pub guard: Box<Account<'info, Guard>>,
    /// CHECK: native-SOL receiver and Guard rent receiver; key fixed by the Guard (`has_one`).
    #[account(mut)]
    pub owner: UncheckedAccount<'info>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    pub quote_mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub token_account: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: ATA(guard, mint), address checked and created in the handler.
    #[account(mut)]
    pub temp_in: UncheckedAccount<'info>,
    /// CHECK: ATA(guard, quote_mint), address checked and created in the handler.
    #[account(mut)]
    pub temp_quote: UncheckedAccount<'info>,
    /// CHECK: key fixed by the Guard, state parsed by `dex::read_pool`.
    #[account(mut)]
    pub pool: UncheckedAccount<'info>,
    #[account(mut)]
    pub base_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub quote_vault: Box<InterfaceAccount<'info, TokenAccount>>,
    pub base_program: Interface<'info, TokenInterface>,
    pub quote_program: Interface<'info, TokenInterface>,
    /// CHECK: compared with the DEX id of the Guard in the handler.
    pub dex_program: UncheckedAccount<'info>,
    /// CHECK: only for non-wSOL quotes, ATA(owner, quote_mint); checked in the handler.
    #[account(mut)]
    pub owner_quote: Option<UncheckedAccount<'info>>,
    /// CHECK: only when the fee is above zero, ATA(config.treasury, quote_mint); checked in the handler.
    #[account(mut)]
    pub treasury_quote: Option<UncheckedAccount<'info>>,
    /// CHECK: always required; must equal `config.treasury`.
    #[account(address = config.treasury)]
    pub treasury: UncheckedAccount<'info>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[event]
pub struct GuardArmed {
    pub owner: Pubkey,
    pub mint: Pubkey,
    pub pool: Pubkey,
    pub protected_amount: u64,
}

#[event]
pub struct GuardUpdated {
    pub owner: Pubkey,
    pub mint: Pubkey,
    pub protected_amount: u64,
}

#[event]
pub struct GuardCancelled {
    pub owner: Pubkey,
    pub mint: Pubkey,
}

#[event]
pub struct GuardExecuted {
    pub owner: Pubkey,
    pub mint: Pubkey,
    pub stage: u8,
    pub amount_in: u64,
    pub amount_out: u64,
    pub fee: u64,
    pub slot: u64,
}

#[error_code]
pub enum GuardError {
    #[msg("Only the program upgrade authority or the config admin can do this.")]
    NotAdmin,
    #[msg("Unused. Kept so the error numbers stay stable.")]
    BadFee,
    #[msg("This quote token is not allowed.")]
    QuoteMintNotAllowed,
    #[msg("The DEX program is not the one this guard uses.")]
    BadDex,
    #[msg("The pool is not a supported pool for this token, or its vaults do not match.")]
    BadPool,
    #[msg("The protected amount must be above zero.")]
    ZeroAmount,
    #[msg("Invalid floor or Stage B settings.")]
    BadParams,
    #[msg("This token has a Token-2022 extension that is not supported.")]
    DangerousExtension,
    #[msg("Only a configured keeper (or, for closing a stale guard, its owner) can do this.")]
    NotKeeper,
    #[msg("Execution is paused.")]
    Paused,
    #[msg("The token account is not delegated to this guard.")]
    DelegateMismatch,
    #[msg("There is nothing to sell: the delegated amount or the balance is zero.")]
    NothingToSell,
    #[msg("The sale returned less than the minimum.")]
    SlippageExceeded,
    #[msg("Stage B is disabled or the pool reserve has not dropped enough.")]
    StageBNotTriggered,
    #[msg("An account passed to the instruction is wrong or not allowed.")]
    BadAccounts,
    #[msg("Arithmetic overflow.")]
    MathOverflow,
    #[msg("The guard is still live and cannot be closed this way.")]
    NotStale,
    #[msg("The execution fee is above the 1% cap.")]
    FeeTooHigh,
    #[msg("The token account must be the owner's associated token account.")]
    NotAta,
    #[msg("The token program does not match the token account.")]
    WrongTokenProgram,
}
