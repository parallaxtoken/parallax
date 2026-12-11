#![no_std]

use parallax_types::{
    ParallaxError, INSTANCE_TTL_EXTEND_TO, INSTANCE_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO,
    PERSISTENT_TTL_THRESHOLD,
};
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, token, Address, BytesN, Env, Symbol,
};

/// Minimum deposit: 1.00 USDC (7-decimal SAC stroops)
const MIN_DEPOSIT_STROOPS: i128 = 10_000_000;

#[contracttype]
#[derive(Clone)]
pub enum DepositKey {
    Admin,
    UsdcToken,
    Settler,
    Route(u64),
    RouteEscrow(u64),
    TotalRoutes,
    TotalVolumeUsdc,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositRoute {
    pub deposit_id: u64,
    pub owner: Address,
    pub ticker: Symbol,
    pub destination_domain: u32,
    pub destination_recipient: BytesN<32>,
    pub min_shares_bps: u32,
    pub active: bool,
    pub total_deposited: i128,
    pub deposit_count: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositReceipt {
    pub deposit_id: u64,
    pub owner: Address,
    pub depositor: Address,
    pub ticker: Symbol,
    pub destination_domain: u32,
    pub destination_recipient: BytesN<32>,
    pub amount_usdc: i128,
    pub ledger_timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositRouteRegistered {
    #[topic]
    pub deposit_id: u64,
    #[topic]
    pub owner: Address,
    pub ticker: Symbol,
    pub destination_domain: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MuxedStockDeposit {
    #[topic]
    pub deposit_id: u64,
    #[topic]
    pub owner: Address,
    pub depositor: Address,
    pub ticker: Symbol,
    pub destination_domain: u32,
    pub destination_recipient: BytesN<32>,
    pub amount_usdc: i128,
    pub ledger_timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteRefunded {
    #[topic]
    pub deposit_id: u64,
    #[topic]
    pub owner: Address,
    pub amount_usdc: i128,
}

#[contract]
pub struct ParallaxDepositRouter;

impl ParallaxDepositRouter {
    fn extend_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    fn is_supported_domain(domain: u32) -> bool {
        matches!(domain, 3 | 5 | 6 | 37)
    }
}

#[contractimpl]
impl ParallaxDepositRouter {
    /// Atomic CAP-0058 constructor configuring the USDC SAC and authorized CCTP settlement relayer.
    pub fn __constructor(env: Env, admin: Address, usdc_token: Address, settler: Address) {
        env.storage().instance().set(&DepositKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&DepositKey::UsdcToken, &usdc_token);
        env.storage().instance().set(&DepositKey::Settler, &settler);
        env.storage().instance().set(&DepositKey::TotalRoutes, &0u64);
        env.storage()
            .instance()
            .set(&DepositKey::TotalVolumeUsdc, &0i128);
        Self::extend_instance(&env);
    }

    /// Registers or updates a deterministic `deposit_id` route (mapped 1:1 to a Protocol 30 muxed
    /// deposit address `W...` on this single contract).
    pub fn register_route(
        env: Env,
        owner: Address,
        deposit_id: u64,
        ticker: Symbol,
        destination_domain: u32,
        destination_recipient: BytesN<32>,
        min_shares_bps: u32,
    ) -> Result<DepositRoute, ParallaxError> {
        owner.require_auth();
        Self::extend_instance(&env);

        if deposit_id == 0
            || !Self::is_supported_domain(destination_domain)
            || min_shares_bps == 0
            || min_shares_bps > 10_000
        {
            return Err(ParallaxError::InvalidParams);
        }

        let key = DepositKey::Route(deposit_id);
        let (total_deposited, deposit_count) =
            if let Some(existing) = env.storage().persistent().get::<DepositKey, DepositRoute>(&key)
            {
                if existing.owner != owner {
                    return Err(ParallaxError::InvalidParams);
                }
                (existing.total_deposited, existing.deposit_count)
            } else {
                let count: u64 = env
                    .storage()
                    .instance()
                    .get(&DepositKey::TotalRoutes)
                    .unwrap_or(0);
                env.storage()
                    .instance()
                    .set(&DepositKey::TotalRoutes, &(count + 1));
                (0i128, 0u32)
            };

        let route = DepositRoute {
            deposit_id,
            owner: owner.clone(),
            ticker: ticker.clone(),
            destination_domain,
            destination_recipient,
            min_shares_bps,
            active: true,
            total_deposited,
            deposit_count,
        };
        env.storage().persistent().set(&key, &route);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);

        DepositRouteRegistered {
            deposit_id,
            owner,
            ticker,
            destination_domain,
        }
        .publish(&env);

        Ok(route)
    }

    /// Owner can pause or resume their muxed deposit route at any time.
    pub fn set_route_active(
        env: Env,
        owner: Address,
        deposit_id: u64,
        active: bool,
    ) -> Result<DepositRoute, ParallaxError> {
        owner.require_auth();
        Self::extend_instance(&env);

        let key = DepositKey::Route(deposit_id);
        let mut route: DepositRoute = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ParallaxError::DepositRouteNotFound)?;
        if route.owner != owner {
            return Err(ParallaxError::InvalidParams);
        }
        route.active = active;
        env.storage().persistent().set(&key, &route);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);
        Ok(route)
    }

    /// Deposits USDC into a registered muxed route ID to trigger a cross-chain stock purchase.
    /// Enforces outer-layer `depositor.require_auth()` and canonical 10-stroop Circle rounding.
    pub fn deposit_for_route(
        env: Env,
        depositor: Address,
        deposit_id: u64,
        amount: i128,
    ) -> Result<DepositReceipt, ParallaxError> {
        depositor.require_auth();
        Self::extend_instance(&env);

        if amount < MIN_DEPOSIT_STROOPS {
            return Err(ParallaxError::InvalidParams);
        }
        let canonical_amount = (amount / 10) * 10;
        if canonical_amount < MIN_DEPOSIT_STROOPS {
            return Err(ParallaxError::InvalidParams);
        }

        let key = DepositKey::Route(deposit_id);
        let mut route: DepositRoute = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ParallaxError::DepositRouteNotFound)?;
        if !route.active {
            return Err(ParallaxError::Paused);
        }

        let usdc: Address = env
            .storage()
            .instance()
            .get(&DepositKey::UsdcToken)
            .ok_or(ParallaxError::InvalidParams)?;
        token::Client::new(&env, &usdc).transfer(
            &depositor,
            &env.current_contract_address(),
            &canonical_amount,
        );

        let escrow_key = DepositKey::RouteEscrow(deposit_id);
        let prev_escrow: i128 = env.storage().persistent().get(&escrow_key).unwrap_or(0);
        let new_escrow = prev_escrow
            .checked_add(canonical_amount)
            .ok_or(ParallaxError::MathOverflow)?;
        env.storage().persistent().set(&escrow_key, &new_escrow);
        env.storage().persistent().extend_ttl(
            &escrow_key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );

        route.total_deposited = route
            .total_deposited
            .checked_add(canonical_amount)
            .ok_or(ParallaxError::MathOverflow)?;
        route.deposit_count = route
            .deposit_count
            .checked_add(1)
            .ok_or(ParallaxError::MathOverflow)?;
        env.storage().persistent().set(&key, &route);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);

        let total_vol: i128 = env
            .storage()
            .instance()
            .get(&DepositKey::TotalVolumeUsdc)
            .unwrap_or(0);
        env.storage().instance().set(
            &DepositKey::TotalVolumeUsdc,
            &total_vol
                .checked_add(canonical_amount)
                .ok_or(ParallaxError::MathOverflow)?,
        );

        let ts = env.ledger().timestamp();
        MuxedStockDeposit {
            deposit_id,
            owner: route.owner.clone(),
            depositor: depositor.clone(),
            ticker: route.ticker.clone(),
            destination_domain: route.destination_domain,
            destination_recipient: route.destination_recipient.clone(),
            amount_usdc: canonical_amount,
            ledger_timestamp: ts,
        }
        .publish(&env);

        Ok(DepositReceipt {
            deposit_id,
            owner: route.owner,
            depositor,
            ticker: route.ticker,
            destination_domain: route.destination_domain,
            destination_recipient: route.destination_recipient,
            amount_usdc: canonical_amount,
            ledger_timestamp: ts,
        })
    }

    /// Non-custodial owner recovery: owner can withdraw any unsettled escrow on their route at any time.
    pub fn refund_route_escrow(
        env: Env,
        owner: Address,
        deposit_id: u64,
    ) -> Result<i128, ParallaxError> {
        owner.require_auth();
        Self::extend_instance(&env);

        let route: DepositRoute = env
            .storage()
            .persistent()
            .get(&DepositKey::Route(deposit_id))
            .ok_or(ParallaxError::DepositRouteNotFound)?;
        if route.owner != owner {
            return Err(ParallaxError::InvalidParams);
        }

        let escrow_key = DepositKey::RouteEscrow(deposit_id);
        let bal: i128 = env.storage().persistent().get(&escrow_key).unwrap_or(0);
        if bal <= 0 {
            return Err(ParallaxError::InvalidParams);
        }
        env.storage().persistent().set(&escrow_key, &0i128);

        let usdc: Address = env
            .storage()
            .instance()
            .get(&DepositKey::UsdcToken)
            .ok_or(ParallaxError::InvalidParams)?;
        token::Client::new(&env, &usdc).transfer(&env.current_contract_address(), &owner, &bal);

        RouteRefunded {
            deposit_id,
            owner,
            amount_usdc: bal,
        }
        .publish(&env);

        Ok(bal)
    }

    pub fn get_route(env: Env, deposit_id: u64) -> Option<DepositRoute> {
        env.storage().persistent().get(&DepositKey::Route(deposit_id))
    }

    pub fn route_escrow(env: Env, deposit_id: u64) -> i128 {
        env.storage()
            .persistent()
            .get(&DepositKey::RouteEscrow(deposit_id))
            .unwrap_or(0)
    }

    pub fn total_routes(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DepositKey::TotalRoutes)
            .unwrap_or(0)
    }

    pub fn total_volume_usdc(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DepositKey::TotalVolumeUsdc)
            .unwrap_or(0)
    }
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;
    use soroban_sdk::{
        symbol_short,
        testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation},
        token::{StellarAssetClient, TokenClient},
        Env, IntoVal,
    };

    #[test]
    fn muxed_route_deposit_auth_and_recovery() {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let settler = Address::generate(&env);
        let owner = Address::generate(&env);
        let depositor = Address::generate(&env);
        let token_admin = Address::generate(&env);

        let usdc_id = env
            .register_stellar_asset_contract_v2(token_admin.clone())
            .address();
        StellarAssetClient::new(&env, &usdc_id).mint(&depositor, &100_000_000);

        let router_id = env.register(ParallaxDepositRouter, (&admin, &usdc_id, &settler));
        let client = ParallaxDepositRouterClient::new(&env, &router_id);

        let dest = BytesN::from_array(&env, &[0xAB; 32]);
        let route = client.register_route(&owner, &4242u64, &symbol_short!("NVDA"), &6u32, &dest, &9800u32);
        assert_eq!(route.deposit_id, 4242);
        assert_eq!(route.destination_domain, 6);

        // Verify exact owner auth on register_route (checked immediately after invocation)
        assert_eq!(
            env.auths(),
            [(
                owner.clone(),
                AuthorizedInvocation {
                    function: AuthorizedFunction::Contract((
                        router_id.clone(),
                        Symbol::new(&env, "register_route"),
                        (
                            owner.clone(),
                            4242u64,
                            symbol_short!("NVDA"),
                            6u32,
                            dest.clone(),
                            9800u32,
                        )
                            .into_val(&env),
                    )),
                    sub_invocations: std::vec![],
                },
            )]
        );
        assert_eq!(client.total_routes(), 1);

        // Deposit 5.0000007 USDC -> canonicalized to 5.0000000 USDC
        let receipt = client.deposit_for_route(&depositor, &4242u64, &50_000_007);
        assert_eq!(receipt.amount_usdc, 50_000_000);
        assert_eq!(client.route_escrow(&4242u64), 50_000_000);
        assert_eq!(client.total_volume_usdc(), 50_000_000);

        // Pause route blocks new deposits
        client.set_route_active(&owner, &4242u64, &false);
        assert_eq!(
            client.try_deposit_for_route(&depositor, &4242u64, &20_000_000),
            Err(Ok(ParallaxError::Paused))
        );

        // Non-custodial owner recovery returns 100% of unsettled escrow
        let refunded = client.refund_route_escrow(&owner, &4242u64);
        assert_eq!(refunded, 50_000_000);
        assert_eq!(TokenClient::new(&env, &usdc_id).balance(&owner), 50_000_000);
        assert_eq!(client.route_escrow(&4242u64), 0);
    }
}
