//! S5 spike (scry-2ez.15), THROWAWAY: steps 4-9 of SPEC 6.4 against a real DEX program.
//! Same PDA scheme as Guard (`["guard", owner, base_mint]`), but no Guard account, no Config,
//! no checks: scry-0ow.40 ports the working parts into `scry_guard::execute` and deletes this crate.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
};
use anchor_spl::associated_token::{create_idempotent, AssociatedToken, Create};
use anchor_spl::token_interface::{
    close_account, transfer_checked, CloseAccount, Mint, TokenAccount, TransferChecked,
};

declare_id!("8aeRLzXgweBm18Bjf7uMMixY24WFXo6DLGDknmrV1DP5");

#[program]
pub mod s5_spike {
    use super::*;

    /// `dex_data` is the full instruction data of the DEX call (discriminator + args from its IDL).
    /// `remaining_accounts` are the DEX accounts in the DEX's own order; a key equal to the guard PDA
    /// is signed with the guard seeds, writability is copied from the outer transaction.
    pub fn swap_via_guard<'info>(ctx: Context<'info, SwapViaGuard<'info>>, amount: u64, min_out: u64, dex_data: Vec<u8>) -> Result<()> {
        let a = &ctx.accounts;
        let guard = a.guard.key();
        let bump = ctx.bumps.guard;
        let (owner_k, mint_k, bump_s) = (a.owner.key(), a.base_mint.key(), [bump]);
        let seeds: &[&[u8]] = &[b"guard", owner_k.as_ref(), mint_k.as_ref(), &bump_s];

        // temporary accounts owned by the guard PDA, rent paid by the keeper
        for (ata, mint, prog) in [
            (&a.temp_in, a.base_mint.to_account_info(), &a.base_program),
            (&a.temp_quote, a.quote_mint.to_account_info(), &a.quote_program),
        ] {
            create_idempotent(CpiContext::new(
                a.associated_token_program.key(),
                Create {
                    payer: a.keeper.to_account_info(),
                    associated_token: ata.to_account_info(),
                    authority: a.guard.to_account_info(),
                    mint,
                    system_program: a.system_program.to_account_info(),
                    token_program: prog.to_account_info(),
                },
            ))?;
        }

        // step 4: owner's tokens -> temp_in, the guard PDA acts as SPL delegate
        transfer_checked(
            CpiContext::new_with_signer(
                a.base_program.key(),
                TransferChecked {
                    from: a.owner_base.to_account_info(),
                    mint: a.base_mint.to_account_info(),
                    to: a.temp_in.to_account_info(),
                    authority: a.guard.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            a.base_mint.decimals,
        )?;

        // step 5: the DEX swap, the guard PDA is the user
        let metas: Vec<AccountMeta> = ctx
            .remaining_accounts
            .iter()
            .map(|i| AccountMeta { pubkey: i.key(), is_signer: i.key() == guard, is_writable: i.is_writable })
            .collect();
        let ix = Instruction { program_id: a.dex_program.key(), accounts: metas, data: dex_data };
        let mut infos = ctx.remaining_accounts.to_vec();
        infos.push(a.dex_program.to_account_info());
        invoke_signed(&ix, &infos, &[seeds])?;

        // step 6
        let out = u64::from_le_bytes(a.temp_quote.try_borrow_data()?[64..72].try_into().unwrap());
        msg!("s5: out={}", out);
        require!(out >= min_out, S5Error::SlippageExceeded);

        // step 8 (wSOL): close temp_quote, lamports (rent + wSOL) go to the owner as native SOL
        close_account(CpiContext::new_with_signer(
            a.quote_program.key(),
            CloseAccount {
                account: a.temp_quote.to_account_info(),
                destination: a.owner.to_account_info(),
                authority: a.guard.to_account_info(),
            },
            &[seeds],
        ))?;
        // step 9: close temp_in, rent back to the keeper (fails if the swap left tokens in it)
        close_account(CpiContext::new_with_signer(
            a.base_program.key(),
            CloseAccount {
                account: a.temp_in.to_account_info(),
                destination: a.keeper.to_account_info(),
                authority: a.guard.to_account_info(),
            },
            &[seeds],
        ))?;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct SwapViaGuard<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,
    /// CHECK: spike, receives the native SOL
    #[account(mut)]
    pub owner: UncheckedAccount<'info>,
    /// CHECK: PDA ["guard", owner, base_mint], never created
    #[account(seeds = [b"guard", owner.key.as_ref(), base_mint.key().as_ref()], bump)]
    pub guard: UncheckedAccount<'info>,
    pub base_mint: Box<InterfaceAccount<'info, Mint>>,
    /// CHECK: spike
    pub quote_mint: UncheckedAccount<'info>,
    #[account(mut)]
    pub owner_base: Box<InterfaceAccount<'info, TokenAccount>>,
    /// CHECK: ATA(guard, base_mint), created here
    #[account(mut)]
    pub temp_in: UncheckedAccount<'info>,
    /// CHECK: ATA(guard, quote_mint), created here
    #[account(mut)]
    pub temp_quote: UncheckedAccount<'info>,
    /// CHECK: spike
    pub base_program: UncheckedAccount<'info>,
    /// CHECK: spike
    pub quote_program: UncheckedAccount<'info>,
    /// CHECK: spike
    pub dex_program: UncheckedAccount<'info>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[error_code]
pub enum S5Error {
    SlippageExceeded,
}
