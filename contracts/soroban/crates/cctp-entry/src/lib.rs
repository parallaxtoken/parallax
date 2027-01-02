#![no_std]

use parallax_types::{INSTANCE_TTL_EXTEND_TO, INSTANCE_TTL_THRESHOLD};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token,
    vec, xdr::ToXdr, Address, Bytes, BytesN, Env, IntoVal, Map, Symbol, Vec,
};

#[cfg(test)]
mod test;
#[cfg(test)]
mod security_test;
#[cfg(test)]
mod prop_test;

/// Circle's live Stellar CCTP V2 TokenMessengerMinter interface.
/// Mainnet contract: `CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL`.
#[contractclient(name = "TokenMessengerClient")]
pub trait TokenMessenger {
    fn deposit_for_burn(
        env: Env,
        caller: Address,
        amount: i128,
        destination_domain: u32,
        mint_recipient: BytesN<32>,
        burn_token: Address,
        destination_caller: BytesN<32>,
        max_fee: i128,
        min_finality_threshold: u32,
    );

    fn deposit_for_burn_with_hook(
        env: Env,
        caller: Address,
        amount: i128,
        destination_domain: u32,
        mint_recipient: BytesN<32>,
        burn_token: Address,
        destination_caller: BytesN<32>,
        max_fee: i128,
        min_finality_threshold: u32,
        hook_data: Bytes,
    );
}

/// Aquarius Soroban AMM Pool interface (Mainnet XLM/USDC pool ABI).
/// Verified on both Aquarius CP (`CA6PU…CJBE`) and CLMM (`CBBMQ…BUCV`) Mainnet pools.
#[contractclient(name = "AquariusPoolClient")]
pub trait AquariusPool {
    fn get_tokens(env: Env) -> Vec<Address>;
    fn estimate_swap(env: Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128;
    fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128;
}

/// Circle's Forwarding Service hook v0: ASCII `cctp-forward` right-padded to 32 bytes.
pub const FORWARD_HOOK: [u8; 32] = [
    0x63, 0x63, 0x74, 0x70, 0x2d, 0x66, 0x6f, 0x72, 0x77, 0x61, 0x72, 0x64, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

pub const DOMAIN_ETHEREUM: u32 = 0;
pub const DOMAIN_ARBITRUM: u32 = 3;
pub const DOMAIN_SOLANA: u32 = 5;
pub const DOMAIN_BASE: u32 = 6;
pub const DOMAIN_STELLAR: u32 = 27;
pub const DOMAIN_XLAYER: u32 = 37;

const BPS_DENOM: i128 = 10_000;
const STROOPS_PER_CANONICAL: i128 = 10; // Stellar 7-dec -> CCTP 6-dec canonical boundary
const MAX_FEE_BPS_CEILING: u32 = 100; // 1.00% hard ceiling
const MAX_MIN_FEE_CEILING: i128 = 5_0000000; // 5.00 USDC hard ceiling
const MAX_FORWARD_FEE_CEILING: i128 = 2_0000000; // 2.00 USDC hard ceiling
const MIN_TRANSFER_FLOOR: i128 = 1_0000000; // 1.00 USDC minimum
const MAX_FINALITY_THRESHOLD: u32 = 2_000;
const APPROVAL_TTL_LEDGERS: u32 = 60; // ~5 minutes max one-shot allowance

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum CrossChainRouteMode {
    /// 1-hop Circle CCTP V2 directly to Base `ParallaxBook` receiver (domain 6).
    DirectBase = 0,
    /// 1-hop Circle CCTP V2 directly to Solana xStocks (domain 5).
    DirectSolana = 1,
    /// 2-hop Circle CCTP V2 to Base -> Intent solver -> BSC Mainnet `ParallaxBook`.
    BaseToBscIntent = 2,
    /// 1-hop Circle CCTP V2 to Arbitrum (domain 3).
    DirectArbitrum = 3,
    /// 1-hop Circle CCTP V2 to X Layer xStocks (domain 37).
    DirectXLayer = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DomainCfg {
    pub domain: u32,
    /// True for 20-byte EVM addresses (first 12 bytes must be zero); false for 32-byte Solana pubkeys.
    pub evm_style: bool,
    /// When true, invokes `deposit_for_burn_with_hook` carrying Circle's `FORWARD_HOOK`.
    pub forward: bool,
    /// Ceiling on Circle's forwarding `max_fee` in 7-decimal stroops.
    pub max_forward_fee: i128,
    pub enabled: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CctpParams {
    pub fee_bps: u32,
    pub min_fee: i128,
    pub min_transfer: i128,
    pub max_transfer: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BridgeQuote {
    pub amount: i128,
    pub fee: i128,
    pub forward_fee: i128,
    pub wrapper_take: i128,
    pub net_burned: i128,
    pub remainder: i128,
    pub forwarded: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CrossChainStockRequest {
    pub user: Address,
    /// Total USDC (7-decimal stroops) the user authorizes spending.
    pub amount: i128,
    pub destination_domain: u32,
    pub route_mode: CrossChainRouteMode,
    /// 32-byte destination address (left-padded EVM address or 32-byte Solana address).
    pub mint_recipient: BytesN<32>,
    /// Underlying stock ticker (e.g., `NVDA`, `AAPL`, `TSLA`, `MSFT`).
    pub ticker: Symbol,
    /// Minimum guaranteed real shares in 18-decimal WAD (Parallax invariant T2).
    pub min_shares_wad: i128,
    /// Circle forward fee allowance in 7-decimal stroops.
    pub max_fee: i128,
    /// <= 1000 Fast Transfer, 2000 Standard.
    pub min_finality_threshold: u32,
    /// Explicit one-shot allowance expiry ledger (bounded by APPROVAL_TTL_LEDGERS).
    pub approval_expiration_ledger: u32,
    /// User's ceiling on total fee (wrapper + forward).
    pub max_wrapper_fee: i128,
    pub deadline: u64,
}

/// 1-signature USDC cross-chain request with on-chain `delivery_recipient` binding
/// (eliminates off-chain SEP-53 signature popup).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CrossChainStockRequestV2 {
    pub user: Address,
    pub amount: i128,
    pub destination_domain: u32,
    pub route_mode: CrossChainRouteMode,
    pub mint_recipient: BytesN<32>,
    /// Final user destination wallet (left-padded 20-byte EVM or 32-byte Solana pubkey),
    /// signed directly inside the Soroban tx envelope.
    pub delivery_recipient: BytesN<32>,
    pub ticker: Symbol,
    pub min_shares_wad: i128,
    pub max_fee: i128,
    pub min_finality_threshold: u32,
    pub approval_expiration_ledger: u32,
    pub max_wrapper_fee: i128,
    pub deadline: u64,
}

/// 1-signature XLM -> Aquarius USDC -> Circle CCTP V2 cross-chain request.
/// Supports both:
/// - `use_contract_swap = false`: direct zero-custody swap on user's wallet (requires USDC trustline).
/// - `use_contract_swap = true`: contract-intermediated atomic swap + burn (works with ZERO USDC trustline).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CrossChainXlmStockRequest {
    pub user: Address,
    pub xlm_amount: i128,
    pub min_usdc_out: i128,
    pub destination_domain: u32,
    pub route_mode: CrossChainRouteMode,
    pub mint_recipient: BytesN<32>,
    pub delivery_recipient: BytesN<32>,
    pub ticker: Symbol,
    pub min_shares_wad: i128,
    pub max_fee: i128,
    pub min_finality_threshold: u32,
    pub approval_expiration_ledger: u32,
    pub max_wrapper_fee: i128,
    pub deadline: u64,
    pub use_contract_swap: bool,
}

#[contracttype]
#[derive(Clone)]
pub enum EntryKey {
    Admin,
    Usdc,
    TokenMessenger,
    FeeRecipient,
    Params,
    Domains,
    AccruedFees,
    Seq,
    Paused,
    Guard,
    // Additive v2 storage keys (strictly appended for upgrade layout compatibility)
    XlmToken,
    XlmSwapPool,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum CctpEntryError {
    NotAuthorized = 1,
    Paused = 2,
    Reentrancy = 3,
    RequestExpired = 4,
    DomainNotAllowed = 5,
    MintRecipientZero = 6,
    MintRecipientShape = 7,
    BadFinalityThreshold = 8,
    AmountOutOfRange = 9,
    InvalidMinShares = 10,
    FeeAboveUserCap = 11,
    NetTooSmall = 12,
    ForwardFeeInvalid = 13,
    BadParams = 14,
    MathOverflow = 15,
    InvariantViolated = 16,
    ApprovalExpiryInvalid = 17,
    SelfDomain = 18,
    InsufficientAccruedFees = 19,
    XlmSwapNotConfigured = 20,
    SwapPoolInvalid = 21,
    DeliveryRecipientZero = 22,
    DeliveryRecipientShape = 23,
    SwapOutputTooLow = 24,
    XlmAmountInvalid = 25,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CrossChainStockInitiated {
    #[topic]
    pub user: Address,
    #[topic]
    pub ticker: Symbol,
    pub transfer_id: BytesN<32>,
    pub seq: u64,
    pub destination_domain: u32,
    pub route_mode: CrossChainRouteMode,
    pub mint_recipient: BytesN<32>,
    pub min_shares_wad: i128,
    pub amount: i128,
    pub fee: i128,
    pub forward_fee: i128,
    pub wrapper_take: i128,
    pub net_burned: i128,
    pub remainder: i128,
    pub forwarded: bool,
    pub burn_token: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CrossChainStockInitiatedV2 {
    #[topic]
    pub user: Address,
    #[topic]
    pub ticker: Symbol,
    pub transfer_id: BytesN<32>,
    pub seq: u64,
    pub destination_domain: u32,
    pub route_mode: CrossChainRouteMode,
    pub mint_recipient: BytesN<32>,
    pub delivery_recipient: BytesN<32>,
    pub min_shares_wad: i128,
    pub xlm_spent: i128,
    pub amount: i128,
    pub fee: i128,
    pub forward_fee: i128,
    pub wrapper_take: i128,
    pub net_burned: i128,
    pub remainder: i128,
    pub forwarded: bool,
    pub contract_swap: bool,
    pub burn_token: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct XlmSwapPoolUpdated {
    pub xlm_token: Address,
    pub swap_pool: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CctpFeesWithdrawn {
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CctpAdminChanged {
    #[topic]
    pub new_admin: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CctpPauseChanged {
    pub paused: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CctpDomainConfigured {
    #[topic]
    pub domain: u32,
    pub evm_style: bool,
    pub forward: bool,
    pub max_forward_fee: i128,
    pub enabled: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CctpEntryUpgraded {
    pub new_wasm_hash: BytesN<32>,
}

#[contract]
pub struct ParallaxCctpEntry;

impl ParallaxCctpEntry {
    fn extend_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    fn require_admin(env: &Env) -> Address {
        let admin: Address = env
            .storage()
            .instance()
            .get(&EntryKey::Admin)
            .expect("admin missing");
        admin.require_auth();
        Self::extend_instance(env);
        admin
    }

    fn check_recipient_shape(recipient: &BytesN<32>, evm_style: bool) -> Result<(), CctpEntryError> {
        let bytes = recipient.to_array();
        if bytes.iter().all(|&b| b == 0) {
            return Err(CctpEntryError::MintRecipientZero);
        }
        if evm_style && bytes[0..12].iter().any(|&b| b != 0) {
            return Err(CctpEntryError::MintRecipientShape);
        }
        Ok(())
    }

    fn check_delivery_recipient_shape(
        recipient: &BytesN<32>,
        evm_style: bool,
    ) -> Result<(), CctpEntryError> {
        let bytes = recipient.to_array();
        if bytes.iter().all(|&b| b == 0) {
            return Err(CctpEntryError::DeliveryRecipientZero);
        }
        if evm_style && bytes[0..12].iter().any(|&b| b != 0) {
            return Err(CctpEntryError::DeliveryRecipientShape);
        }
        Ok(())
    }

    fn compute_quote(
        params: &CctpParams,
        domain_cfg: &DomainCfg,
        amount: i128,
        forward_fee: i128,
    ) -> Result<BridgeQuote, CctpEntryError> {
        if amount < params.min_transfer || amount > params.max_transfer {
            return Err(CctpEntryError::AmountOutOfRange);
        }
        if forward_fee < 0 {
            return Err(CctpEntryError::ForwardFeeInvalid);
        }
        let eff_forward_fee = if domain_cfg.forward {
            if forward_fee == 0 || forward_fee > domain_cfg.max_forward_fee {
                return Err(CctpEntryError::ForwardFeeInvalid);
            }
            forward_fee
        } else {
            0
        };

        let pct_fee = amount
            .checked_mul(params.fee_bps as i128)
            .ok_or(CctpEntryError::MathOverflow)?
            .checked_div(BPS_DENOM)
            .ok_or(CctpEntryError::MathOverflow)?;
        let base_fee = if pct_fee > params.min_fee {
            pct_fee
        } else {
            params.min_fee
        };
        let total_fee = if base_fee > eff_forward_fee {
            base_fee
        } else {
            eff_forward_fee
        };

        let wrapper_take = total_fee
            .checked_sub(eff_forward_fee)
            .ok_or(CctpEntryError::MathOverflow)?;

        let after_fee = amount
            .checked_sub(total_fee)
            .ok_or(CctpEntryError::NetTooSmall)?;
        if after_fee < STROOPS_PER_CANONICAL {
            return Err(CctpEntryError::NetTooSmall);
        }

        // Round down to 10-stroop canonical boundary so Circle leaves 0 stroops residual.
        let net_burned = (after_fee / STROOPS_PER_CANONICAL) * STROOPS_PER_CANONICAL;
        let remainder = after_fee - net_burned;

        if domain_cfg.forward && eff_forward_fee > net_burned / 10 {
            return Err(CctpEntryError::ForwardFeeInvalid);
        }

        Ok(BridgeQuote {
            amount,
            fee: total_fee,
            forward_fee: eff_forward_fee,
            wrapper_take,
            net_burned,
            remainder,
            forwarded: domain_cfg.forward,
        })
    }

    fn enter_guarded(env: &Env, user: &Address) -> Result<(), CctpEntryError> {
        user.require_auth();
        Self::extend_instance(env);

        if env
            .storage()
            .instance()
            .get(&EntryKey::Paused)
            .unwrap_or(false)
        {
            return Err(CctpEntryError::Paused);
        }
        if env.storage().temporary().has(&EntryKey::Guard) {
            return Err(CctpEntryError::Reentrancy);
        }
        env.storage().temporary().set(&EntryKey::Guard, &true);
        Ok(())
    }

    fn exit_guarded(env: &Env) {
        env.storage().temporary().remove(&EntryKey::Guard);
    }

    fn invoke_cctp_burn(
        env: &Env,
        messenger_addr: &Address,
        caller: &Address,
        usdc_addr: &Address,
        cfg: &DomainCfg,
        destination_domain: u32,
        mint_recipient: &BytesN<32>,
        net_burned: i128,
        forward_fee: i128,
        min_finality_threshold: u32,
    ) {
        let messenger = TokenMessengerClient::new(env, messenger_addr);
        let zero_caller = BytesN::from_array(env, &[0u8; 32]);
        if cfg.forward {
            let hook = Bytes::from_array(env, &FORWARD_HOOK);
            messenger.deposit_for_burn_with_hook(
                caller,
                &net_burned,
                &destination_domain,
                mint_recipient,
                usdc_addr,
                &zero_caller,
                &forward_fee,
                &min_finality_threshold,
                &hook,
            );
        } else {
            messenger.deposit_for_burn(
                caller,
                &net_burned,
                &destination_domain,
                mint_recipient,
                usdc_addr,
                &zero_caller,
                &0i128,
                &min_finality_threshold,
            );
        }
    }

    fn next_transfer_id(env: &Env, me: &Address, cur_ledger: u32) -> (u64, BytesN<32>) {
        let seq: u64 = env.storage().instance().get(&EntryKey::Seq).unwrap_or(0) + 1;
        env.storage().instance().set(&EntryKey::Seq, &seq);

        let mut id_preimage = me.to_xdr(env);
        id_preimage.append(&seq.to_xdr(env));
        id_preimage.append(&cur_ledger.to_xdr(env));
        let transfer_id: BytesN<32> = env.crypto().sha256(&id_preimage).into();
        (seq, transfer_id)
    }
}

#[contractimpl]
impl ParallaxCctpEntry {
    pub fn __constructor(
        env: Env,
        admin: Address,
        usdc: Address,
        token_messenger: Address,
        fee_recipient: Address,
        fee_bps: u32,
        min_fee: i128,
        min_transfer: i128,
        max_transfer: i128,
    ) {
        assert!(fee_bps <= MAX_FEE_BPS_CEILING, "fee_bps ceiling exceeded");
        assert!(
            (0..=MAX_MIN_FEE_CEILING).contains(&min_fee),
            "min_fee out of bounds"
        );
        assert!(
            min_transfer >= MIN_TRANSFER_FLOOR && max_transfer >= min_transfer,
            "transfer range invalid"
        );

        let params = CctpParams {
            fee_bps,
            min_fee,
            min_transfer,
            max_transfer,
        };
        let domains: Map<u32, DomainCfg> = Map::new(&env);

        env.storage().instance().set(&EntryKey::Admin, &admin);
        env.storage().instance().set(&EntryKey::Usdc, &usdc);
        env.storage()
            .instance()
            .set(&EntryKey::TokenMessenger, &token_messenger);
        env.storage()
            .instance()
            .set(&EntryKey::FeeRecipient, &fee_recipient);
        env.storage().instance().set(&EntryKey::Params, &params);
        env.storage().instance().set(&EntryKey::Domains, &domains);
        env.storage().instance().set(&EntryKey::AccruedFees, &0i128);
        env.storage().instance().set(&EntryKey::Seq, &0u64);
        env.storage().instance().set(&EntryKey::Paused, &false);
        Self::extend_instance(&env);
    }

    pub fn set_domain(
        env: Env,
        domain: u32,
        evm_style: bool,
        forward: bool,
        max_forward_fee: i128,
        enabled: bool,
    ) -> Result<(), CctpEntryError> {
        Self::require_admin(&env);
        if domain == DOMAIN_STELLAR {
            return Err(CctpEntryError::SelfDomain);
        }
        if !(0..=MAX_FORWARD_FEE_CEILING).contains(&max_forward_fee) {
            return Err(CctpEntryError::BadParams);
        }
        if forward && max_forward_fee == 0 {
            return Err(CctpEntryError::BadParams);
        }

        let mut domains: Map<u32, DomainCfg> = env
            .storage()
            .instance()
            .get(&EntryKey::Domains)
            .unwrap_or(Map::new(&env));
        domains.set(
            domain,
            DomainCfg {
                domain,
                evm_style,
                forward,
                max_forward_fee,
                enabled,
            },
        );
        env.storage().instance().set(&EntryKey::Domains, &domains);
        CctpDomainConfigured {
            domain,
            evm_style,
            forward,
            max_forward_fee,
            enabled,
        }
        .publish(&env);
        Ok(())
    }

    /// Admin-only configuration of the Soroban-native Aquarius XLM/USDC pool used by
    /// `buy_stock_cross_chain_with_xlm`. Validates fail-closed that `pool.get_tokens()`
    /// equals `[xlm_token, usdc]`.
    pub fn set_xlm_swap_pool(
        env: Env,
        xlm_token: Address,
        swap_pool: Address,
    ) -> Result<(), CctpEntryError> {
        Self::require_admin(&env);
        let usdc_addr: Address = env
            .storage()
            .instance()
            .get(&EntryKey::Usdc)
            .expect("usdc missing");
        if xlm_token == usdc_addr {
            return Err(CctpEntryError::SwapPoolInvalid);
        }

        let pool = AquariusPoolClient::new(&env, &swap_pool);
        let tokens = pool.get_tokens();
        if tokens.len() != 2
            || tokens.get(0) != Some(xlm_token.clone())
            || tokens.get(1) != Some(usdc_addr)
        {
            return Err(CctpEntryError::SwapPoolInvalid);
        }

        env.storage()
            .instance()
            .set(&EntryKey::XlmToken, &xlm_token);
        env.storage()
            .instance()
            .set(&EntryKey::XlmSwapPool, &swap_pool);

        XlmSwapPoolUpdated {
            xlm_token,
            swap_pool,
        }
        .publish(&env);
        Ok(())
    }

    pub fn xlm_swap_config(env: Env) -> Option<(Address, Address)> {
        let xlm: Option<Address> = env.storage().instance().get(&EntryKey::XlmToken);
        let pool: Option<Address> = env.storage().instance().get(&EntryKey::XlmSwapPool);
        match (xlm, pool) {
            (Some(x), Some(p)) => Some((x, p)),
            _ => None,
        }
    }

    pub fn set_paused(env: Env, paused: bool) {
        Self::require_admin(&env);
        env.storage().instance().set(&EntryKey::Paused, &paused);
        CctpPauseChanged { paused }.publish(&env);
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        Self::require_admin(&env);
        env.storage().instance().set(&EntryKey::Admin, &new_admin);
        CctpAdminChanged { new_admin }.publish(&env);
    }

    pub fn params(env: Env) -> CctpParams {
        env.storage()
            .instance()
            .get(&EntryKey::Params)
            .expect("params missing")
    }

    pub fn domain_cfg(env: Env, domain: u32) -> Option<DomainCfg> {
        let domains: Map<u32, DomainCfg> = env
            .storage()
            .instance()
            .get(&EntryKey::Domains)
            .unwrap_or(Map::new(&env));
        domains.get(domain)
    }

    pub fn accrued_fees(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&EntryKey::AccruedFees)
            .unwrap_or(0)
    }

    pub fn seq(env: Env) -> u64 {
        env.storage().instance().get(&EntryKey::Seq).unwrap_or(0)
    }

    /// Computes a v1-compatible `BridgeQuote` (`wrapper_take`, `forward_fee`, and
    /// 10-stroop canonical `net_burned = floor_10(amount - total_fee)`).
    ///
    /// Note on v1 vs v2/XLM `net_burned`:
    /// - Legacy v1 (`buy_stock_cross_chain`) burns `q.net_burned`, leaving `forward_fee`
    ///   in the user's wallet while Circle still deducts `forward_fee` on destination.
    /// - 1-signature v2/XLM (`buy_stock_cross_chain_v2` and `buy_stock_cross_chain_with_xlm`)
    ///   preserve this `quote()` calculation for fee validation (`fee`, `forward_fee`,
    ///   `wrapper_take`) but burn the full remaining canonical `floor_10(amount - q.wrapper_take)`
    ///   because Circle deducts `forward_fee` inside `net_burned` on destination, ensuring
    ///   zero `forward_fee` USDC is ever left stranded in the contract or user's wallet.
    pub fn quote(
        env: Env,
        amount: i128,
        destination_domain: u32,
        forward_fee: i128,
    ) -> Result<BridgeQuote, CctpEntryError> {
        let params: CctpParams = env
            .storage()
            .instance()
            .get(&EntryKey::Params)
            .expect("params missing");
        let domains: Map<u32, DomainCfg> = env
            .storage()
            .instance()
            .get(&EntryKey::Domains)
            .unwrap_or(Map::new(&env));
        let cfg = domains
            .get(destination_domain)
            .ok_or(CctpEntryError::DomainNotAllowed)?;
        if !cfg.enabled {
            return Err(CctpEntryError::DomainNotAllowed);
        }
        Self::compute_quote(&params, &cfg, amount, forward_fee)
    }

    /// Legacy v1 zero-custody cross-chain stock purchase entry point (preserved 100% intact).
    pub fn buy_stock_cross_chain(
        env: Env,
        req: CrossChainStockRequest,
    ) -> Result<BytesN<32>, CctpEntryError> {
        Self::enter_guarded(&env, &req.user)?;
        let result = Self::buy_v1_inner(&env, req);
        Self::exit_guarded(&env);
        result
    }

    /// 1-signature USDC cross-chain stock/stablecoin entry point with on-chain `delivery_recipient`.
    pub fn buy_stock_cross_chain_v2(
        env: Env,
        req: CrossChainStockRequestV2,
    ) -> Result<BytesN<32>, CctpEntryError> {
        Self::enter_guarded(&env, &req.user)?;
        let result = Self::buy_v2_usdc_inner(&env, req);
        Self::exit_guarded(&env);
        result
    }

    /// 1-signature XLM -> Aquarius USDC -> Circle CCTP V2 atomic entry point.
    /// - `use_contract_swap = false`: direct zero-custody swap on `req.user` (requires USDC trustline).
    /// - `use_contract_swap = true`: contract-intermediated atomic swap & burn (works with ZERO USDC trustline).
    pub fn buy_stock_cross_chain_with_xlm(
        env: Env,
        req: CrossChainXlmStockRequest,
    ) -> Result<BytesN<32>, CctpEntryError> {
        Self::enter_guarded(&env, &req.user)?;
        let result = Self::buy_v2_xlm_inner(&env, req);
        Self::exit_guarded(&env);
        result
    }

    fn buy_v1_inner(env: &Env, req: CrossChainStockRequest) -> Result<BytesN<32>, CctpEntryError> {
        let now = env.ledger().timestamp();
        if req.deadline < now {
            return Err(CctpEntryError::RequestExpired);
        }
        if req.min_shares_wad <= 0 {
            return Err(CctpEntryError::InvalidMinShares);
        }
        if req.min_finality_threshold > MAX_FINALITY_THRESHOLD {
            return Err(CctpEntryError::BadFinalityThreshold);
        }

        let cur_ledger = env.ledger().sequence();
        if req.approval_expiration_ledger < cur_ledger
            || req.approval_expiration_ledger > cur_ledger.saturating_add(APPROVAL_TTL_LEDGERS)
        {
            return Err(CctpEntryError::ApprovalExpiryInvalid);
        }

        let params: CctpParams = env
            .storage()
            .instance()
            .get(&EntryKey::Params)
            .expect("params missing");
        let domains: Map<u32, DomainCfg> = env
            .storage()
            .instance()
            .get(&EntryKey::Domains)
            .unwrap_or(Map::new(env));
        let cfg = domains
            .get(req.destination_domain)
            .ok_or(CctpEntryError::DomainNotAllowed)?;
        if !cfg.enabled {
            return Err(CctpEntryError::DomainNotAllowed);
        }

        Self::check_recipient_shape(&req.mint_recipient, cfg.evm_style)?;
        let q = Self::compute_quote(&params, &cfg, req.amount, req.max_fee)?;
        if q.fee > req.max_wrapper_fee {
            return Err(CctpEntryError::FeeAboveUserCap);
        }

        let usdc_addr: Address = env
            .storage()
            .instance()
            .get(&EntryKey::Usdc)
            .expect("usdc missing");
        let messenger_addr: Address = env
            .storage()
            .instance()
            .get(&EntryKey::TokenMessenger)
            .expect("messenger missing");
        let me = env.current_contract_address();
        let usdc = token::Client::new(env, &usdc_addr);

        let accrued_before: i128 = env
            .storage()
            .instance()
            .get(&EntryKey::AccruedFees)
            .unwrap_or(0);
        let bal_before = usdc.balance(&me);

        // 1. Collect ONLY our protocol fee (`wrapper_take`). Principal never touches `me`.
        if q.wrapper_take > 0 {
            usdc.transfer(&req.user, &me, &q.wrapper_take);
        }

        // 2. Grant one-shot exact allowance from user -> Circle TokenMessenger for `net_burned`.
        usdc.approve(
            &req.user,
            &messenger_addr,
            &q.net_burned,
            &req.approval_expiration_ledger,
        );

        // 3. Burn via Circle TokenMessenger with `caller = req.user` (zero-custody invariant).
        Self::invoke_cctp_burn(
            env,
            &messenger_addr,
            &req.user,
            &usdc_addr,
            &cfg,
            req.destination_domain,
            &req.mint_recipient,
            q.net_burned,
            q.forward_fee,
            req.min_finality_threshold,
        );

        // 4. Zero-principal-custody postcondition check: contract delta == wrapper_take ONLY.
        let bal_after = usdc.balance(&me);
        if bal_after != bal_before + q.wrapper_take {
            return Err(CctpEntryError::InvariantViolated);
        }

        let accrued_after = accrued_before + q.wrapper_take;
        env.storage()
            .instance()
            .set(&EntryKey::AccruedFees, &accrued_after);

        let (seq, transfer_id) = Self::next_transfer_id(env, &me, cur_ledger);

        CrossChainStockInitiated {
            user: req.user,
            ticker: req.ticker,
            transfer_id: transfer_id.clone(),
            seq,
            destination_domain: req.destination_domain,
            route_mode: req.route_mode,
            mint_recipient: req.mint_recipient,
            min_shares_wad: req.min_shares_wad,
            amount: req.amount,
            fee: q.fee,
            forward_fee: q.forward_fee,
            wrapper_take: q.wrapper_take,
            net_burned: q.net_burned,
            remainder: q.remainder,
            forwarded: q.forwarded,
            burn_token: usdc_addr,
        }
        .publish(env);

        Ok(transfer_id)
    }

    fn buy_v2_usdc_inner(
        env: &Env,
        req: CrossChainStockRequestV2,
    ) -> Result<BytesN<32>, CctpEntryError> {
        let now = env.ledger().timestamp();
        if req.deadline < now {
            return Err(CctpEntryError::RequestExpired);
        }
        if req.min_shares_wad <= 0 {
            return Err(CctpEntryError::InvalidMinShares);
        }
        if req.min_finality_threshold > MAX_FINALITY_THRESHOLD {
            return Err(CctpEntryError::BadFinalityThreshold);
        }

        let cur_ledger = env.ledger().sequence();
        if req.approval_expiration_ledger < cur_ledger
            || req.approval_expiration_ledger > cur_ledger.saturating_add(APPROVAL_TTL_LEDGERS)
        {
            return Err(CctpEntryError::ApprovalExpiryInvalid);
        }

        let params: CctpParams = env
            .storage()
            .instance()
            .get(&EntryKey::Params)
            .expect("params missing");
        let domains: Map<u32, DomainCfg> = env
            .storage()
            .instance()
            .get(&EntryKey::Domains)
            .unwrap_or(Map::new(env));
        let cfg = domains
            .get(req.destination_domain)
            .ok_or(CctpEntryError::DomainNotAllowed)?;
        if !cfg.enabled {
            return Err(CctpEntryError::DomainNotAllowed);
        }

        Self::check_recipient_shape(&req.mint_recipient, cfg.evm_style)?;
        Self::check_delivery_recipient_shape(&req.delivery_recipient, cfg.evm_style)?;

        let q = Self::compute_quote(&params, &cfg, req.amount, req.max_fee)?;
        if q.fee > req.max_wrapper_fee {
            return Err(CctpEntryError::FeeAboveUserCap);
        }

        let usdc_addr: Address = env
            .storage()
            .instance()
            .get(&EntryKey::Usdc)
            .expect("usdc missing");
        let messenger_addr: Address = env
            .storage()
            .instance()
            .get(&EntryKey::TokenMessenger)
            .expect("messenger missing");
        let me = env.current_contract_address();
        let usdc = token::Client::new(env, &usdc_addr);

        let accrued_before: i128 = env
            .storage()
            .instance()
            .get(&EntryKey::AccruedFees)
            .unwrap_or(0);
        let bal_before = usdc.balance(&me);

        // 1. Collect ONLY protocol fee (`wrapper_take`).
        if q.wrapper_take > 0 {
            usdc.transfer(&req.user, &me, &q.wrapper_take);
        }

        // 2. Burn full remaining canonical amount (Circle deducts `forward_fee` inside `net_burned`).
        let after_wrapper = req
            .amount
            .checked_sub(q.wrapper_take)
            .ok_or(CctpEntryError::NetTooSmall)?;
        let net_burned = (after_wrapper / STROOPS_PER_CANONICAL) * STROOPS_PER_CANONICAL;
        let remainder = after_wrapper - net_burned;
        if net_burned < STROOPS_PER_CANONICAL {
            return Err(CctpEntryError::NetTooSmall);
        }
        if cfg.forward && q.forward_fee > net_burned / 10 {
            return Err(CctpEntryError::ForwardFeeInvalid);
        }

        usdc.approve(
            &req.user,
            &messenger_addr,
            &net_burned,
            &req.approval_expiration_ledger,
        );

        Self::invoke_cctp_burn(
            env,
            &messenger_addr,
            &req.user,
            &usdc_addr,
            &cfg,
            req.destination_domain,
            &req.mint_recipient,
            net_burned,
            q.forward_fee,
            req.min_finality_threshold,
        );

        let bal_after = usdc.balance(&me);
        if bal_after != bal_before + q.wrapper_take {
            return Err(CctpEntryError::InvariantViolated);
        }

        let accrued_after = accrued_before + q.wrapper_take;
        env.storage()
            .instance()
            .set(&EntryKey::AccruedFees, &accrued_after);

        let (seq, transfer_id) = Self::next_transfer_id(env, &me, cur_ledger);

        CrossChainStockInitiatedV2 {
            user: req.user,
            ticker: req.ticker,
            transfer_id: transfer_id.clone(),
            seq,
            destination_domain: req.destination_domain,
            route_mode: req.route_mode,
            mint_recipient: req.mint_recipient,
            delivery_recipient: req.delivery_recipient,
            min_shares_wad: req.min_shares_wad,
            xlm_spent: 0,
            amount: req.amount,
            fee: q.fee,
            forward_fee: q.forward_fee,
            wrapper_take: q.wrapper_take,
            net_burned,
            remainder,
            forwarded: q.forwarded,
            contract_swap: false,
            burn_token: usdc_addr,
        }
        .publish(env);

        Ok(transfer_id)
    }

    fn buy_v2_xlm_inner(
        env: &Env,
        req: CrossChainXlmStockRequest,
    ) -> Result<BytesN<32>, CctpEntryError> {
        let now = env.ledger().timestamp();
        if req.deadline < now {
            return Err(CctpEntryError::RequestExpired);
        }
        if req.xlm_amount <= 0 || req.min_usdc_out <= 0 {
            return Err(CctpEntryError::XlmAmountInvalid);
        }
        if req.min_shares_wad <= 0 {
            return Err(CctpEntryError::InvalidMinShares);
        }
        if req.min_finality_threshold > MAX_FINALITY_THRESHOLD {
            return Err(CctpEntryError::BadFinalityThreshold);
        }

        let cur_ledger = env.ledger().sequence();
        if req.approval_expiration_ledger < cur_ledger
            || req.approval_expiration_ledger > cur_ledger.saturating_add(APPROVAL_TTL_LEDGERS)
        {
            return Err(CctpEntryError::ApprovalExpiryInvalid);
        }

        let xlm_addr: Address = env
            .storage()
            .instance()
            .get(&EntryKey::XlmToken)
            .ok_or(CctpEntryError::XlmSwapNotConfigured)?;
        let swap_pool_addr: Address = env
            .storage()
            .instance()
            .get(&EntryKey::XlmSwapPool)
            .ok_or(CctpEntryError::XlmSwapNotConfigured)?;

        let params: CctpParams = env
            .storage()
            .instance()
            .get(&EntryKey::Params)
            .expect("params missing");
        let domains: Map<u32, DomainCfg> = env
            .storage()
            .instance()
            .get(&EntryKey::Domains)
            .unwrap_or(Map::new(env));
        let cfg = domains
            .get(req.destination_domain)
            .ok_or(CctpEntryError::DomainNotAllowed)?;
        if !cfg.enabled {
            return Err(CctpEntryError::DomainNotAllowed);
        }

        Self::check_recipient_shape(&req.mint_recipient, cfg.evm_style)?;
        Self::check_delivery_recipient_shape(&req.delivery_recipient, cfg.evm_style)?;

        let usdc_addr: Address = env
            .storage()
            .instance()
            .get(&EntryKey::Usdc)
            .expect("usdc missing");
        let messenger_addr: Address = env
            .storage()
            .instance()
            .get(&EntryKey::TokenMessenger)
            .expect("messenger missing");
        let me = env.current_contract_address();

        let xlm = token::Client::new(env, &xlm_addr);
        let usdc = token::Client::new(env, &usdc_addr);
        let pool = AquariusPoolClient::new(env, &swap_pool_addr);

        let accrued_before: i128 = env
            .storage()
            .instance()
            .get(&EntryKey::AccruedFees)
            .unwrap_or(0);
        let xlm_bal_before = xlm.balance(&me);
        let usdc_bal_before = usdc.balance(&me);

        let xlm_u128 = u128::try_from(req.xlm_amount).map_err(|_| CctpEntryError::XlmAmountInvalid)?;
        let min_usdc_u128 =
            u128::try_from(req.min_usdc_out).map_err(|_| CctpEntryError::XlmAmountInvalid)?;

        // 1. Atomic XLM -> USDC swap through pinned Aquarius pool
        let usdc_out_u128 = if req.use_contract_swap {
            // Approach 2: works even for brand-new Stellar wallets with ZERO Circle USDC trustline!
            xlm.transfer(&req.user, &me, &req.xlm_amount);
            env.authorize_as_current_contract(vec![
                env,
                InvokerContractAuthEntry::Contract(SubContractInvocation {
                    context: ContractContext {
                        contract: xlm_addr.clone(),
                        fn_name: Symbol::new(env, "transfer"),
                        args: (me.clone(), swap_pool_addr.clone(), req.xlm_amount).into_val(env),
                    },
                    sub_invocations: vec![env],
                }),
            ]);
            pool.swap(&me, &0u32, &1u32, &xlm_u128, &min_usdc_u128)
        } else {
            // Approach 1: strict zero-custody direct swap on user's wallet (requires USDC trustline)
            pool.swap(&req.user, &0u32, &1u32, &xlm_u128, &min_usdc_u128)
        };

        let usdc_swapped =
            i128::try_from(usdc_out_u128).map_err(|_| CctpEntryError::MathOverflow)?;
        if usdc_swapped < req.min_usdc_out {
            return Err(CctpEntryError::SwapOutputTooLow);
        }

        // 2. Validate quote & fee caps on exact received USDC
        let q = Self::compute_quote(&params, &cfg, usdc_swapped, req.max_fee)?;
        if q.fee > req.max_wrapper_fee {
            return Err(CctpEntryError::FeeAboveUserCap);
        }

        // Burn full remaining canonical USDC (Circle deducts `forward_fee` inside `net_burned`)
        // so ZERO forward_fee USDC is ever left stranded in `me` or the user's wallet.
        let after_wrapper = usdc_swapped
            .checked_sub(q.wrapper_take)
            .ok_or(CctpEntryError::NetTooSmall)?;
        let net_burned = (after_wrapper / STROOPS_PER_CANONICAL) * STROOPS_PER_CANONICAL;
        let remainder = after_wrapper - net_burned; // 0..=9 stroops (<= $0.0000009)
        if net_burned < STROOPS_PER_CANONICAL {
            return Err(CctpEntryError::NetTooSmall);
        }
        if cfg.forward && q.forward_fee > net_burned / 10 {
            return Err(CctpEntryError::ForwardFeeInvalid);
        }

        // 3. Burn via Circle CCTP V2 TokenMessengerMinter
        let expected_usdc_retained = if req.use_contract_swap {
            // Contract already holds `usdc_swapped`; approve & burn `net_burned` as `caller = me`.
            usdc.approve(
                &me,
                &messenger_addr,
                &net_burned,
                &req.approval_expiration_ledger,
            );
            Self::invoke_cctp_burn(
                env,
                &messenger_addr,
                &me,
                &usdc_addr,
                &cfg,
                req.destination_domain,
                &req.mint_recipient,
                net_burned,
                q.forward_fee,
                req.min_finality_threshold,
            );
            // Only wrapper_take + 0..=9 stroops canonical dust remain; 0 principal retained.
            q.wrapper_take + remainder
        } else {
            // Strict zero-custody: user holds `usdc_swapped`; pull ONLY `wrapper_take`, burn as `req.user`.
            if q.wrapper_take > 0 {
                usdc.transfer(&req.user, &me, &q.wrapper_take);
            }
            usdc.approve(
                &req.user,
                &messenger_addr,
                &net_burned,
                &req.approval_expiration_ledger,
            );
            Self::invoke_cctp_burn(
                env,
                &messenger_addr,
                &req.user,
                &usdc_addr,
                &cfg,
                req.destination_domain,
                &req.mint_recipient,
                net_burned,
                q.forward_fee,
                req.min_finality_threshold,
            );
            q.wrapper_take
        };

        // 4. Strict Dual Postconditions: 0 XLM retained AND 0 USDC principal retained!
        if xlm.balance(&me) != xlm_bal_before {
            return Err(CctpEntryError::InvariantViolated);
        }
        if usdc.balance(&me) != usdc_bal_before + expected_usdc_retained {
            return Err(CctpEntryError::InvariantViolated);
        }

        let accrued_after = accrued_before + expected_usdc_retained;
        env.storage()
            .instance()
            .set(&EntryKey::AccruedFees, &accrued_after);

        let (seq, transfer_id) = Self::next_transfer_id(env, &me, cur_ledger);

        CrossChainStockInitiatedV2 {
            user: req.user,
            ticker: req.ticker,
            transfer_id: transfer_id.clone(),
            seq,
            destination_domain: req.destination_domain,
            route_mode: req.route_mode,
            mint_recipient: req.mint_recipient,
            delivery_recipient: req.delivery_recipient,
            min_shares_wad: req.min_shares_wad,
            xlm_spent: req.xlm_amount,
            amount: usdc_swapped,
            fee: q.fee,
            forward_fee: q.forward_fee,
            wrapper_take: q.wrapper_take,
            net_burned,
            remainder,
            forwarded: q.forwarded,
            contract_swap: req.use_contract_swap,
            burn_token: usdc_addr,
        }
        .publish(env);

        Ok(transfer_id)
    }

    pub fn withdraw_fees(env: Env, amount: i128) -> Result<(), CctpEntryError> {
        Self::require_admin(&env);
        if amount <= 0 {
            return Err(CctpEntryError::BadParams);
        }
        let accrued: i128 = env
            .storage()
            .instance()
            .get(&EntryKey::AccruedFees)
            .unwrap_or(0);
        if amount > accrued {
            return Err(CctpEntryError::InsufficientAccruedFees);
        }
        let usdc_addr: Address = env
            .storage()
            .instance()
            .get(&EntryKey::Usdc)
            .expect("usdc missing");
        let recipient: Address = env
            .storage()
            .instance()
            .get(&EntryKey::FeeRecipient)
            .expect("fee_recipient missing");
        token::Client::new(&env, &usdc_addr).transfer(
            &env.current_contract_address(),
            &recipient,
            &amount,
        );
        env.storage()
            .instance()
            .set(&EntryKey::AccruedFees, &(accrued - amount));
        CctpFeesWithdrawn {
            to: recipient,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        Self::require_admin(&env);
        env.deployer()
            .update_current_contract(soroban_sdk::ContractExecutable::Wasm(new_wasm_hash.clone()));
        CctpEntryUpgraded { new_wasm_hash }.publish(&env);
    }
}
