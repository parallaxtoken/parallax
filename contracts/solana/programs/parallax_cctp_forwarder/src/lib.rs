use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, Transfer};

// Replace with your generated keypair pubkey via `anchor keys sync` before devnet/mainnet deploy.
declare_id!("PRLX111111111111111111111111111111111111111");

/// Canonical Jupiter v6 Aggregator Program ID on Solana Mainnet-Beta.
pub const JUPITER_V6_PROGRAM_ID: Pubkey = pubkey!("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");

pub const STATUS_OPEN: u8 = 0;
pub const STATUS_FILLED: u8 = 1;
pub const STATUS_REFUNDED: u8 = 2;

/// Parallax Solana CCTP V2 Forwarder
///
/// Mirrors `contracts/src/ParallaxCctpReceiver.sol` on Base:
/// 1. `register_intent`: Escrows CCTP-minted Solana USDC under a deterministic PDA keyed by `transfer_id`.
/// 2. `fill_intent`: Executes a CPI swap through Jupiter v6, verifies `owner_stock_ata` received
///    at least `min_tokens_out` (enforcing the user's signed share floor on-chain), verifies 0 residual
///    USDC remains in escrow, and closes the escrow account.
/// 3. `claim_refund`: Permissionless recovery callable exclusively by `intent.owner` to reclaim
///    100% of their native Solana USDC at any time while the intent is open.
#[program]
pub mod parallax_cctp_forwarder {
    use super::*;

    pub fn register_intent(
        ctx: Context<RegisterIntent>,
        transfer_id: [u8; 32],
        owner: Pubkey,
        usdc_amount: u64,
        min_tokens_out: u64,
        deadline: i64,
    ) -> Result<()> {
        let clock = Clock::get()?;
        require!(transfer_id != [0u8; 32], ParallaxError::BadParams);
        require!(owner != Pubkey::default(), ParallaxError::BadParams);
        require!(usdc_amount > 0, ParallaxError::BadParams);
        require!(min_tokens_out > 0, ParallaxError::BadParams);
        require!(deadline > clock.unix_timestamp, ParallaxError::BadParams);

        // Transfer native USDC from relayer / CCTP receiver into PDA-owned escrow ATA
        let cpi_ctx = CpiContext::new(
            ctx.accounts.token_program.to_account_info(),
            Transfer {
                from: ctx.accounts.payer_usdc_ata.to_account_info(),
                to: ctx.accounts.escrow_usdc.to_account_info(),
                authority: ctx.accounts.payer.to_account_info(),
            },
        );
        token::transfer(cpi_ctx, usdc_amount)?;

        let intent = &mut ctx.accounts.intent;
        intent.transfer_id = transfer_id;
        intent.owner = owner;
        intent.usdc_mint = ctx.accounts.usdc_mint.key();
        intent.stock_mint = ctx.accounts.stock_mint.key();
        intent.usdc_amount = usdc_amount;
        intent.min_tokens_out = min_tokens_out;
        intent.deadline = deadline;
        intent.status = STATUS_OPEN;
        intent.bump = ctx.bumps.intent;

        emit!(IntentRegistered {
            transfer_id,
            owner,
            stock_mint: intent.stock_mint,
            usdc_amount,
            min_tokens_out,
            deadline,
        });

        Ok(())
    }

    pub fn fill_intent<'info>(
        ctx: Context<'_, '_, '_, 'info, FillIntent<'info>>,
        transfer_id: [u8; 32],
        jupiter_swap_ix_data: Vec<u8>,
    ) -> Result<()> {
        let clock = Clock::get()?;
        let intent = &mut ctx.accounts.intent;

        require!(intent.status == STATUS_OPEN, ParallaxError::NotOpen);
        require!(clock.unix_timestamp <= intent.deadline, ParallaxError::Expired);
        require!(
            ctx.accounts.jupiter_program.key() == JUPITER_V6_PROGRAM_ID,
            ParallaxError::RouterNotAllowed
        );
        require!(!jupiter_swap_ix_data.is_empty(), ParallaxError::BadParams);

        // Snapshot owner's xStock balance BEFORE Jupiter CPI swap
        let stock_before = ctx.accounts.owner_stock_ata.amount;
        let intent_key = intent.key();
        let intent_bump = intent.bump;

        // Build Jupiter v6 CPI instruction from remaining accounts, marking Intent PDA as signer
        let metas: Vec<AccountMeta> = ctx
            .remaining_accounts
            .iter()
            .map(|acc| {
                let is_signer = acc.key() == intent_key || acc.is_signer;
                if acc.is_writable {
                    AccountMeta::new(acc.key(), is_signer)
                } else {
                    AccountMeta::new_readonly(acc.key(), is_signer)
                }
            })
            .collect();

        let ix = Instruction {
            program_id: JUPITER_V6_PROGRAM_ID,
            accounts: metas,
            data: jupiter_swap_ix_data,
        };

        let signer_seeds: &[&[&[u8]]] = &[&[b"intent", transfer_id.as_ref(), &[intent_bump]]];
        invoke_signed(&ix, ctx.remaining_accounts, signer_seeds)?;

        // Reload accounts after CPI to verify exact on-chain deltas
        ctx.accounts.owner_stock_ata.reload()?;
        ctx.accounts.escrow_usdc.reload()?;

        let stock_delta = ctx
            .accounts
            .owner_stock_ata
            .amount
            .checked_sub(stock_before)
            .ok_or(ParallaxError::MathOverflow)?;

        // T2 Invariant: enforce signed share floor atomically on-chain
        require!(
            stock_delta >= intent.min_tokens_out,
            ParallaxError::ShareFloorNotMet
        );

        // T1 Invariant: verify zero USDC left trapped in escrow
        require!(
            ctx.accounts.escrow_usdc.amount == 0,
            ParallaxError::NonZeroResidual
        );

        intent.status = STATUS_FILLED;

        // Close empty escrow token account, returning rent lamports to filler/rent_receiver
        let close_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            CloseAccount {
                account: ctx.accounts.escrow_usdc.to_account_info(),
                destination: ctx.accounts.filler.to_account_info(),
                authority: intent.to_account_info(),
            },
            signer_seeds,
        );
        token::close_account(close_ctx)?;

        emit!(IntentFilled {
            transfer_id,
            owner: intent.owner,
            stock_mint: intent.stock_mint,
            usdc_spent: intent.usdc_amount,
            tokens_delivered: stock_delta,
            filler: ctx.accounts.filler.key(),
        });

        Ok(())
    }

    pub fn claim_refund(ctx: Context<ClaimRefund>, transfer_id: [u8; 32]) -> Result<()> {
        let intent = &mut ctx.accounts.intent;
        require!(intent.status == STATUS_OPEN, ParallaxError::NotOpen);

        let refund_amount = ctx.accounts.escrow_usdc.amount;
        let signer_seeds: &[&[&[u8]]] = &[&[b"intent", transfer_id.as_ref(), &[intent.bump]]];

        // Return 100% of escrowed USDC directly to owner's USDC ATA
        let transfer_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            Transfer {
                from: ctx.accounts.escrow_usdc.to_account_info(),
                to: ctx.accounts.owner_usdc_ata.to_account_info(),
                authority: intent.to_account_info(),
            },
            signer_seeds,
        );
        token::transfer(transfer_ctx, refund_amount)?;

        // Close escrow token account, returning rent to owner
        let close_ctx = CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            CloseAccount {
                account: ctx.accounts.escrow_usdc.to_account_info(),
                destination: ctx.accounts.owner.to_account_info(),
                authority: intent.to_account_info(),
            },
            signer_seeds,
        );
        token::close_account(close_ctx)?;

        intent.status = STATUS_REFUNDED;

        emit!(IntentRefunded {
            transfer_id,
            owner: intent.owner,
            usdc_amount: refund_amount,
        });

        Ok(())
    }
}

#[account]
pub struct CrossChainIntent {
    pub transfer_id: [u8; 32],
    pub owner: Pubkey,
    pub usdc_mint: Pubkey,
    pub stock_mint: Pubkey,
    pub usdc_amount: u64,
    pub min_tokens_out: u64,
    pub deadline: i64,
    pub status: u8,
    pub bump: u8,
}

impl CrossChainIntent {
    pub const LEN: usize = 8 + 32 + 32 + 32 + 32 + 8 + 8 + 8 + 1 + 1;
}

#[derive(Accounts)]
#[instruction(transfer_id: [u8; 32])]
pub struct RegisterIntent<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    pub usdc_mint: Account<'info, Mint>,
    pub stock_mint: Account<'info, Mint>,

    #[account(
        mut,
        token::mint = usdc_mint,
        token::authority = payer
    )]
    pub payer_usdc_ata: Account<'info, TokenAccount>,

    #[account(
        init,
        payer = payer,
        space = CrossChainIntent::LEN,
        seeds = [b"intent", transfer_id.as_ref()],
        bump
    )]
    pub intent: Account<'info, CrossChainIntent>,

    #[account(
        init,
        payer = payer,
        seeds = [b"escrow", transfer_id.as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = intent
    )]
    pub escrow_usdc: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
#[instruction(transfer_id: [u8; 32])]
pub struct FillIntent<'info> {
    #[account(mut)]
    pub filler: Signer<'info>,

    #[account(
        mut,
        seeds = [b"intent", transfer_id.as_ref()],
        bump = intent.bump
    )]
    pub intent: Account<'info, CrossChainIntent>,

    #[account(
        mut,
        seeds = [b"escrow", transfer_id.as_ref()],
        bump,
        token::mint = intent.usdc_mint,
        token::authority = intent
    )]
    pub escrow_usdc: Account<'info, TokenAccount>,

    #[account(
        mut,
        token::mint = intent.stock_mint,
        token::authority = intent.owner
    )]
    pub owner_stock_ata: Account<'info, TokenAccount>,

    /// CHECK: Verified strictly against canonical `JUPITER_V6_PROGRAM_ID`.
    pub jupiter_program: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(transfer_id: [u8; 32])]
pub struct ClaimRefund<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,

    #[account(
        mut,
        seeds = [b"intent", transfer_id.as_ref()],
        bump = intent.bump,
        has_one = owner @ ParallaxError::NotOwner
    )]
    pub intent: Account<'info, CrossChainIntent>,

    #[account(
        mut,
        seeds = [b"escrow", transfer_id.as_ref()],
        bump,
        token::mint = intent.usdc_mint,
        token::authority = intent
    )]
    pub escrow_usdc: Account<'info, TokenAccount>,

    #[account(
        mut,
        token::mint = intent.usdc_mint,
        token::authority = owner
    )]
    pub owner_usdc_ata: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

#[event]
pub struct IntentRegistered {
    pub transfer_id: [u8; 32],
    pub owner: Pubkey,
    pub stock_mint: Pubkey,
    pub usdc_amount: u64,
    pub min_tokens_out: u64,
    pub deadline: i64,
}

#[event]
pub struct IntentFilled {
    pub transfer_id: [u8; 32],
    pub owner: Pubkey,
    pub stock_mint: Pubkey,
    pub usdc_spent: u64,
    pub tokens_delivered: u64,
    pub filler: Pubkey,
}

#[event]
pub struct IntentRefunded {
    pub transfer_id: [u8; 32],
    pub owner: Pubkey,
    pub usdc_amount: u64,
}

#[error_code]
pub enum ParallaxError {
    #[msg("Invalid intent parameters")]
    BadParams,
    #[msg("Intent is not open")]
    NotOpen,
    #[msg("Intent deadline has passed")]
    Expired,
    #[msg("Caller is not the intent owner")]
    NotOwner,
    #[msg("Swap router program is not allowlisted (Jupiter v6 only)")]
    RouterNotAllowed,
    #[msg("Delivered xStock tokens below signed share floor")]
    ShareFloorNotMet,
    #[msg("Escrow USDC must be zero after fill")]
    NonZeroResidual,
    #[msg("Arithmetic overflow")]
    MathOverflow,
}
