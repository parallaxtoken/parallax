#![no_std]
//! ParallaxDvpRouter: zero-custody atomic Delivery-vs-Payment (DvP) settlement contract
//! for regulated Stellar assets (DTCC Tokenization Service equities, ETFs, and U.S. Treasuries).
//!
//! Design invariants:
//! - Zero contract custody: neither USDC nor the regulated security token ever sits in this
//!   contract. Transfers move directly `buyer <-> maker` (or `party_a <-> party_b` for
//!   24/7 collateral mobility swaps such as DTC T-Bill <-> DTC Equity).
//! - Works natively with `AUTH_REQUIRED` / `AUTH_REVOCABLE` Stellar Asset Contracts (SACs)
//!   and OpenZeppelin Soroban RWA (ERC-3643) tokens without requiring this contract address
//!   to be whitelisted to hold regulated securities.
//! - Enforces both `min_shares_wad` (ShareFloor) and `max_price_usdc_per_share` on-chain
//!   using live share/NAV unit multipliers and dynamic token `decimals()`.
//! - Two-step admin handover (`propose_admin` -> `accept_admin`).

use parallax_types::{
    pow10_i128, INSTANCE_TTL_EXTEND_TO, INSTANCE_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO,
    PERSISTENT_TTL_THRESHOLD, WAD,
};
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token,
    Address, BytesN, Env, Symbol,
};

#[cfg(test)]
mod test;

/// Optional on-chain identity / compliance registry interface (ERC-3643 / OpenZeppelin Soroban RWA).
#[contractclient(name = "ComplianceRegistryClient")]
pub trait ComplianceRegistryTrait {
    fn is_verified(env: Env, wallet: Address) -> bool;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum DvpError {
    Paused = 1,
    InvalidParams = 2,
    DeadlineExpired = 3,
    AssetNotRegistered = 4,
    AssetInactive = 5,
    NotEligible = 6,
    ShareFloorNotMet = 7,
    PriceAboveLimit = 8,
    MathOverflow = 9,
    InvariantViolated = 10,
    NoPendingAdmin = 11,
    Unauthorized = 12,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum DvpAssetClass {
    Equity = 0,
    Etf = 1,
    Treasury = 2,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum DvpComplianceMode {
    Open = 0,
    StellarAuthRequired = 1,
    SorobanErc3643 = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DvpAssetConfig {
    pub ticker: Symbol,
    pub asset_class: DvpAssetClass,
    pub compliance_mode: DvpComplianceMode,
    /// 9-byte CUSIP identifier (or all zeros if none).
    pub cusip: BytesN<9>,
    /// Optional ERC-3643 / OpenZeppelin Soroban RWA identity registry contract.
    pub compliance_registry: Option<Address>,
    /// 18-decimal WAD share/NAV multiplier (`1e18` = 1:1 parity).
    pub unit_wad: i128,
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DvpReceipt {
    pub dvp_id: u64,
    pub buyer: Address,
    pub maker: Address,
    pub asset: Address,
    pub asset_class: DvpAssetClass,
    pub cusip: BytesN<9>,
    pub usdc_amount: i128,
    pub asset_amount: i128,
    pub shares_wad: i128,
    pub unit_wad: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CollateralSwapReceipt {
    pub dvp_id: u64,
    pub party_a: Address,
    pub party_b: Address,
    pub asset_a: Address,
    pub amount_a: i128,
    pub asset_b: Address,
    pub amount_b: i128,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    PendingAdmin,
    Usdc,
    Paused,
    Seq,
    Asset(Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DvpAssetRegistered {
    #[topic]
    pub asset: Address,
    pub ticker: Symbol,
    pub asset_class: DvpAssetClass,
    pub compliance_mode: DvpComplianceMode,
    pub cusip: BytesN<9>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DvpAssetStatusChanged {
    #[topic]
    pub asset: Address,
    pub active: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DvpAssetUnitUpdated {
    #[topic]
    pub asset: Address,
    pub unit_wad: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DvpSettled {
    #[topic]
    pub dvp_id: u64,
    #[topic]
    pub buyer: Address,
    #[topic]
    pub maker: Address,
    pub asset: Address,
    pub asset_class: DvpAssetClass,
    pub cusip: BytesN<9>,
    pub usdc_amount: i128,
    pub asset_amount: i128,
    pub shares_wad: i128,
    pub unit_wad: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CollateralSwapped {
    #[topic]
    pub dvp_id: u64,
    #[topic]
    pub party_a: Address,
    #[topic]
    pub party_b: Address,
    pub asset_a: Address,
    pub amount_a: i128,
    pub asset_b: Address,
    pub amount_b: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DvpPausedChanged {
    pub paused: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DvpAdminProposed {
    #[topic]
    pub pending_admin: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DvpAdminAccepted {
    #[topic]
    pub new_admin: Address,
}

#[contract]
pub struct ParallaxDvpRouter;

impl ParallaxDvpRouter {
    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    fn require_admin(env: &Env) -> Address {
        let admin: Address = env
            .storage()
            .instance()
            .get(&Key::Admin)
            .expect("admin missing");
        admin.require_auth();
        Self::bump_instance(env);
        admin
    }

    fn ensure_not_paused(env: &Env) -> Result<(), DvpError> {
        if env.storage().instance().get(&Key::Paused).unwrap_or(false) {
            return Err(DvpError::Paused);
        }
        Ok(())
    }

    fn next_seq(env: &Env) -> u64 {
        let id: u64 = env.storage().instance().get(&Key::Seq).unwrap_or(0) + 1;
        env.storage().instance().set(&Key::Seq, &id);
        id
    }

    fn put_asset(env: &Env, asset: &Address, cfg: &DvpAssetConfig) {
        let key = Key::Asset(asset.clone());
        env.storage().persistent().set(&key, cfg);
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
    }

    fn load_active_asset(env: &Env, asset: &Address) -> Result<DvpAssetConfig, DvpError> {
        let cfg: DvpAssetConfig = env
            .storage()
            .persistent()
            .get(&Key::Asset(asset.clone()))
            .ok_or(DvpError::AssetNotRegistered)?;
        if !cfg.active {
            return Err(DvpError::AssetInactive);
        }
        Ok(cfg)
    }

    fn check_compliance(env: &Env, cfg: &DvpAssetConfig, wallet: &Address) -> Result<(), DvpError> {
        if cfg.compliance_mode == DvpComplianceMode::SorobanErc3643 {
            let Some(reg) = &cfg.compliance_registry else {
                return Err(DvpError::NotEligible);
            };
            let ok = match ComplianceRegistryClient::new(env, reg).try_is_verified(wallet) {
                Ok(Ok(v)) => v,
                _ => false,
            };
            if !ok {
                return Err(DvpError::NotEligible);
            }
        }
        Ok(())
    }
}

#[contractimpl]
impl ParallaxDvpRouter {
    pub fn __constructor(env: Env, admin: Address, usdc: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Usdc, &usdc);
        env.storage().instance().set(&Key::Paused, &false);
        env.storage().instance().set(&Key::Seq, &0u64);
        Self::bump_instance(&env);
    }

    // ----- admin (2-step handover; admin can never move user funds) -----

    pub fn set_paused(env: Env, paused: bool) {
        Self::require_admin(&env);
        env.storage().instance().set(&Key::Paused, &paused);
        DvpPausedChanged { paused }.publish(&env);
    }

    pub fn propose_admin(env: Env, pending_admin: Address) {
        Self::require_admin(&env);
        env.storage()
            .instance()
            .set(&Key::PendingAdmin, &pending_admin);
        DvpAdminProposed { pending_admin }.publish(&env);
    }

    pub fn accept_admin(env: Env) -> Result<Address, DvpError> {
        let pending: Address = env
            .storage()
            .instance()
            .get(&Key::PendingAdmin)
            .ok_or(DvpError::NoPendingAdmin)?;
        pending.require_auth();
        Self::bump_instance(&env);
        env.storage().instance().set(&Key::Admin, &pending);
        env.storage().instance().remove(&Key::PendingAdmin);
        DvpAdminAccepted {
            new_admin: pending.clone(),
        }
        .publish(&env);
        Ok(pending)
    }

    pub fn register_asset(env: Env, asset: Address, cfg: DvpAssetConfig) -> Result<(), DvpError> {
        Self::require_admin(&env);
        if cfg.unit_wad <= 0 {
            return Err(DvpError::InvalidParams);
        }
        if cfg.compliance_mode == DvpComplianceMode::SorobanErc3643
            && cfg.compliance_registry.is_none()
        {
            return Err(DvpError::InvalidParams);
        }
        Self::put_asset(&env, &asset, &cfg);
        DvpAssetRegistered {
            asset,
            ticker: cfg.ticker,
            asset_class: cfg.asset_class,
            compliance_mode: cfg.compliance_mode,
            cusip: cfg.cusip,
        }
        .publish(&env);
        Ok(())
    }

    pub fn set_asset_active(env: Env, asset: Address, active: bool) -> Result<(), DvpError> {
        Self::require_admin(&env);
        let mut cfg: DvpAssetConfig = env
            .storage()
            .persistent()
            .get(&Key::Asset(asset.clone()))
            .ok_or(DvpError::AssetNotRegistered)?;
        cfg.active = active;
        Self::put_asset(&env, &asset, &cfg);
        DvpAssetStatusChanged { asset, active }.publish(&env);
        Ok(())
    }

    /// Updates the 18-decimal share/NAV multiplier (e.g. post-split or Treasury accrual).
    pub fn set_asset_unit(env: Env, asset: Address, unit_wad: i128) -> Result<(), DvpError> {
        Self::require_admin(&env);
        if unit_wad <= 0 {
            return Err(DvpError::InvalidParams);
        }
        let mut cfg: DvpAssetConfig = env
            .storage()
            .persistent()
            .get(&Key::Asset(asset.clone()))
            .ok_or(DvpError::AssetNotRegistered)?;
        cfg.unit_wad = unit_wad;
        Self::put_asset(&env, &asset, &cfg);
        DvpAssetUnitUpdated { asset, unit_wad }.publish(&env);
        Ok(())
    }

    // ----- zero-custody atomic DvP settlement -----

    /// Settles `buyer` USDC <-> `maker` regulated Stellar asset (Equity / ETF / Treasury)
    /// directly wallet-to-wallet in one atomic transaction. This contract never holds either
    /// token, so `AUTH_REQUIRED` DTC tokens settle directly between whitelisted wallets.
    pub fn execute_dvp_buy(
        env: Env,
        buyer: Address,
        maker: Address,
        asset: Address,
        usdc_amount: i128,
        asset_amount: i128,
        min_shares_wad: i128,
        max_price_usdc_per_share: i128,
        deadline: u64,
    ) -> Result<DvpReceipt, DvpError> {
        buyer.require_auth();
        maker.require_auth();
        Self::bump_instance(&env);
        Self::ensure_not_paused(&env)?;

        if buyer == maker
            || usdc_amount <= 0
            || asset_amount <= 0
            || min_shares_wad <= 0
            || max_price_usdc_per_share <= 0
        {
            return Err(DvpError::InvalidParams);
        }
        if env.ledger().timestamp() > deadline {
            return Err(DvpError::DeadlineExpired);
        }

        let cfg = Self::load_active_asset(&env, &asset)?;
        Self::check_compliance(&env, &cfg, &buyer)?;
        Self::check_compliance(&env, &cfg, &maker)?;

        let usdc_addr: Address = env.storage().instance().get(&Key::Usdc).expect("usdc");
        if asset == usdc_addr {
            return Err(DvpError::InvalidParams);
        }

        let usdc = token::Client::new(&env, &usdc_addr);
        let tok = token::Client::new(&env, &asset);
        let me = env.current_contract_address();

        let tok_scale = pow10_i128(tok.decimals()).map_err(|_| DvpError::InvalidParams)?;
        let shares_wad = asset_amount
            .checked_mul(cfg.unit_wad)
            .ok_or(DvpError::MathOverflow)?
            / tok_scale;
        if shares_wad < min_shares_wad {
            return Err(DvpError::ShareFloorNotMet);
        }

        // Price ceiling: usdc_amount <= shares_wad * max_price_usdc_per_share / WAD
        let max_allowed_usdc = shares_wad
            .checked_mul(max_price_usdc_per_share)
            .ok_or(DvpError::MathOverflow)?
            / WAD;
        if usdc_amount > max_allowed_usdc {
            return Err(DvpError::PriceAboveLimit);
        }

        let buyer_tok_before = tok.balance(&buyer);
        let maker_usdc_before = usdc.balance(&maker);
        let me_usdc_before = usdc.balance(&me);
        let me_tok_before = tok.balance(&me);

        // Effects before external interactions
        let dvp_id = Self::next_seq(&env);

        // Direct wallet-to-wallet atomic transfers (zero contract custody)
        usdc.transfer(&buyer, &maker, &usdc_amount);
        tok.transfer(&maker, &buyer, &asset_amount);

        // Exact balance delta & zero-custody postconditions
        let buyer_tok_delta = tok
            .balance(&buyer)
            .checked_sub(buyer_tok_before)
            .ok_or(DvpError::MathOverflow)?;
        let maker_usdc_delta = usdc
            .balance(&maker)
            .checked_sub(maker_usdc_before)
            .ok_or(DvpError::MathOverflow)?;
        if buyer_tok_delta != asset_amount
            || maker_usdc_delta != usdc_amount
            || usdc.balance(&me) != me_usdc_before
            || tok.balance(&me) != me_tok_before
        {
            return Err(DvpError::InvariantViolated);
        }

        DvpSettled {
            dvp_id,
            buyer: buyer.clone(),
            maker: maker.clone(),
            asset: asset.clone(),
            asset_class: cfg.asset_class,
            cusip: cfg.cusip.clone(),
            usdc_amount,
            asset_amount,
            shares_wad,
            unit_wad: cfg.unit_wad,
        }
        .publish(&env);

        Ok(DvpReceipt {
            dvp_id,
            buyer,
            maker,
            asset,
            asset_class: cfg.asset_class,
            cusip: cfg.cusip,
            usdc_amount,
            asset_amount,
            shares_wad,
            unit_wad: cfg.unit_wad,
        })
    }

    /// 24/7 collateral mobility: atomically swaps two registered regulated Stellar assets
    /// (e.g. DTC U.S. Treasury T-Bills <-> DTC SPY/NVDA) directly between two whitelisted
    /// wallets with zero contract custody.
    pub fn execute_dvp_swap(
        env: Env,
        party_a: Address,
        party_b: Address,
        asset_a: Address,
        amount_a: i128,
        asset_b: Address,
        amount_b: i128,
        deadline: u64,
    ) -> Result<CollateralSwapReceipt, DvpError> {
        party_a.require_auth();
        party_b.require_auth();
        Self::bump_instance(&env);
        Self::ensure_not_paused(&env)?;

        if party_a == party_b || asset_a == asset_b || amount_a <= 0 || amount_b <= 0 {
            return Err(DvpError::InvalidParams);
        }
        if env.ledger().timestamp() > deadline {
            return Err(DvpError::DeadlineExpired);
        }

        let cfg_a = Self::load_active_asset(&env, &asset_a)?;
        let cfg_b = Self::load_active_asset(&env, &asset_b)?;
        Self::check_compliance(&env, &cfg_a, &party_a)?;
        Self::check_compliance(&env, &cfg_a, &party_b)?;
        Self::check_compliance(&env, &cfg_b, &party_a)?;
        Self::check_compliance(&env, &cfg_b, &party_b)?;

        let tok_a = token::Client::new(&env, &asset_a);
        let tok_b = token::Client::new(&env, &asset_b);
        let me = env.current_contract_address();

        let b_recv_a_before = tok_a.balance(&party_b);
        let a_recv_b_before = tok_b.balance(&party_a);
        let me_a_before = tok_a.balance(&me);
        let me_b_before = tok_b.balance(&me);

        let dvp_id = Self::next_seq(&env);

        tok_a.transfer(&party_a, &party_b, &amount_a);
        tok_b.transfer(&party_b, &party_a, &amount_b);

        if tok_a.balance(&party_b) - b_recv_a_before != amount_a
            || tok_b.balance(&party_a) - a_recv_b_before != amount_b
            || tok_a.balance(&me) != me_a_before
            || tok_b.balance(&me) != me_b_before
        {
            return Err(DvpError::InvariantViolated);
        }

        CollateralSwapped {
            dvp_id,
            party_a: party_a.clone(),
            party_b: party_b.clone(),
            asset_a: asset_a.clone(),
            amount_a,
            asset_b: asset_b.clone(),
            amount_b,
        }
        .publish(&env);

        Ok(CollateralSwapReceipt {
            dvp_id,
            party_a,
            party_b,
            asset_a,
            amount_a,
            asset_b,
            amount_b,
        })
    }

    // ----- reads -----

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).expect("admin")
    }

    pub fn pending_admin(env: Env) -> Option<Address> {
        env.storage().instance().get(&Key::PendingAdmin)
    }

    pub fn usdc(env: Env) -> Address {
        env.storage().instance().get(&Key::Usdc).expect("usdc")
    }

    pub fn is_paused(env: Env) -> bool {
        env.storage().instance().get(&Key::Paused).unwrap_or(false)
    }

    pub fn dvp_seq(env: Env) -> u64 {
        env.storage().instance().get(&Key::Seq).unwrap_or(0)
    }

    pub fn get_asset(env: Env, asset: Address) -> Option<DvpAssetConfig> {
        env.storage().persistent().get(&Key::Asset(asset))
    }

    pub fn check_eligible(env: Env, asset: Address, wallet: Address) -> Result<bool, DvpError> {
        let cfg = Self::load_active_asset(&env, &asset)?;
        Ok(Self::check_compliance(&env, &cfg, &wallet).is_ok())
    }
}
