#![no_std]

use parallax_types::{INSTANCE_TTL_EXTEND_TO, INSTANCE_TTL_THRESHOLD};
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token,
    xdr::FromXdr, Address, Bytes, BytesN, Env, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum SoroswapAdapterError {
    InvalidParams = 1,
    InvalidRouteData = 2,
    InvalidPath = 3,
    OutputTokenMismatch = 4,
    SlippageExceeded = 5,
    DeadlineExpired = 6,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AdapterDataKey {
    Admin,
    SoroswapRouter,
}

/// XDR-encoded `route_data` payload passed by `ParallaxBook::fill` to `execute_route`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SoroswapRouteData {
    /// Ordered swap path `[token_in, ..., token_out]` (minimum 2 hops).
    pub path: Vec<Address>,
    /// Minimum output tokens required from Soroswap (slippage floor).
    pub amount_out_min: i128,
    /// Unix timestamp deadline forwarded to Soroswap router.
    pub deadline: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SoroswapRouterUpdated {
    #[topic]
    pub new_router: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SoroswapAdminUpdated {
    #[topic]
    pub new_admin: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SoroswapRouteExecuted {
    #[topic]
    pub token_in: Address,
    #[topic]
    pub token_out: Address,
    pub recipient: Address,
    pub amount_in: i128,
    pub amount_out: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SoroswapAdapterUpgraded {
    pub new_wasm_hash: BytesN<32>,
}

/// Soroswap Router V1 cross-contract interface (Testnet & Mainnet).
#[contractclient(name = "SoroswapRouterClient")]
pub trait SoroswapRouterInterface {
    fn swap_exact_tokens_for_tokens(
        env: Env,
        amount_in: i128,
        amount_out_min: i128,
        path: Vec<Address>,
        to: Address,
        deadline: u64,
    ) -> Vec<i128>;
}

#[contract]
pub struct SoroswapAdapter;

impl SoroswapAdapter {
    fn extend_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    fn require_admin(env: &Env) -> Address {
        let admin: Address = env
            .storage()
            .instance()
            .get(&AdapterDataKey::Admin)
            .expect("admin missing");
        admin.require_auth();
        Self::extend_instance(env);
        admin
    }
}

#[contractimpl]
impl SoroswapAdapter {
    /// Atomic CAP-0058 constructor binding the admin and target Soroswap Router contract.
    pub fn __constructor(env: Env, admin: Address, soroswap_router: Address) {
        env.storage()
            .instance()
            .set(&AdapterDataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&AdapterDataKey::SoroswapRouter, &soroswap_router);
        Self::extend_instance(&env);
    }

    pub fn admin(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&AdapterDataKey::Admin)
            .expect("admin missing")
    }

    pub fn soroswap_router(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&AdapterDataKey::SoroswapRouter)
            .expect("soroswap_router missing")
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        Self::require_admin(&env);
        env.storage()
            .instance()
            .set(&AdapterDataKey::Admin, &new_admin);
        SoroswapAdminUpdated { new_admin }.publish(&env);
    }

    pub fn set_soroswap_router(env: Env, new_router: Address) {
        Self::require_admin(&env);
        env.storage()
            .instance()
            .set(&AdapterDataKey::SoroswapRouter, &new_router);
        SoroswapRouterUpdated { new_router }.publish(&env);
    }

    /// SEP-49 gated contract upgrade.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        Self::require_admin(&env);
        env.deployer()
            .update_current_contract_wasm(new_wasm_hash.clone());
        SoroswapAdapterUpgraded { new_wasm_hash }.publish(&env);
    }

    /// Implements `SwapRouterTrait::execute_route` for `ParallaxBook::fill`.
    /// Routes `amount_in` of `path[0]` through the configured Soroswap Router and delivers
    /// `token_out` directly to `recipient`.
    pub fn execute_route(
        env: Env,
        token_out: Address,
        amount_in: i128,
        recipient: Address,
        route_data: Bytes,
    ) -> Result<i128, SoroswapAdapterError> {
        Self::extend_instance(&env);

        if amount_in <= 0 {
            return Err(SoroswapAdapterError::InvalidParams);
        }

        if route_data.is_empty() {
            return Err(SoroswapAdapterError::InvalidRouteData);
        }

        let decoded = SoroswapRouteData::from_xdr(&env, &route_data)
            .map_err(|_| SoroswapAdapterError::InvalidRouteData)?;

        let path_len = decoded.path.len();
        if path_len < 2 || decoded.amount_out_min < 0 {
            return Err(SoroswapAdapterError::InvalidPath);
        }

        if decoded.deadline < env.ledger().timestamp() {
            return Err(SoroswapAdapterError::DeadlineExpired);
        }

        let token_in = decoded
            .path
            .get(0)
            .ok_or(SoroswapAdapterError::InvalidPath)?;
        let last_token = decoded
            .path
            .get(path_len - 1)
            .ok_or(SoroswapAdapterError::InvalidPath)?;
        if last_token != token_out {
            return Err(SoroswapAdapterError::OutputTokenMismatch);
        }

        let router_addr: Address = env
            .storage()
            .instance()
            .get(&AdapterDataKey::SoroswapRouter)
            .expect("soroswap_router missing");

        // Ensure adapter holds input tokens and approve router for exact swap amount.
        let me = env.current_contract_address();
        let in_client = token::Client::new(&env, &token_in);
        if in_client.balance(&me) < amount_in {
            return Err(SoroswapAdapterError::InvalidParams);
        }
        in_client.approve(
            &me,
            &router_addr,
            &amount_in,
            &(env.ledger().sequence() + 100),
        );

        let soroswap = SoroswapRouterClient::new(&env, &router_addr);
        let amounts = soroswap.swap_exact_tokens_for_tokens(
            &amount_in,
            &decoded.amount_out_min,
            &decoded.path,
            &recipient,
            &decoded.deadline,
        );

        let amount_out = amounts
            .last()
            .ok_or(SoroswapAdapterError::SlippageExceeded)?;
        if amount_out < decoded.amount_out_min || amount_out <= 0 {
            return Err(SoroswapAdapterError::SlippageExceeded);
        }

        SoroswapRouteExecuted {
            token_in,
            token_out,
            recipient,
            amount_in,
            amount_out,
        }
        .publish(&env);

        Ok(amount_out)
    }
}

#[cfg(test)]
mod tests {
    extern crate std;

    use super::*;
    use parallax_types::STROOP;
    use soroban_sdk::{
        testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, Ledger as _},
        token::StellarAssetClient,
        xdr::ToXdr,
        IntoVal, Symbol,
    };

    #[contract]
    pub struct MockSoroswapRouter;

    #[contractimpl]
    impl SoroswapRouterInterface for MockSoroswapRouter {
        fn swap_exact_tokens_for_tokens(
            env: Env,
            amount_in: i128,
            amount_out_min: i128,
            path: Vec<Address>,
            to: Address,
            _deadline: u64,
        ) -> Vec<i128> {
            let token_in = path.get(0).unwrap();
            let token_out = path.get(path.len() - 1).unwrap();
            let router = env.current_contract_address();

            // Simulate 2:1 output rate for deterministic testing
            let amount_out = amount_in / 2;
            assert!(amount_out >= amount_out_min, "slippage exceeded");

            // Deliver token_out from mock router reserves to recipient
            token::Client::new(&env, &token_out).transfer(&router, &to, &amount_out);
            let _ = token_in;

            let mut out = Vec::new(&env);
            out.push_back(amount_in);
            out.push_back(amount_out);
            out
        }
    }

    #[test]
    fn test_execute_route_routes_via_soroswap_and_delivers_to_recipient() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|li| {
            li.timestamp = 1_750_000_000;
            li.sequence_number = 1000;
        });

        let admin = Address::generate(&env);
        let recipient = Address::generate(&env);
        let usdc = env.register_stellar_asset_contract_v2(admin.clone()).address();
        let stock = env.register_stellar_asset_contract_v2(admin.clone()).address();

        let router_id = env.register(MockSoroswapRouter, ());
        let adapter_id = env.register(SoroswapAdapter, (&admin, &router_id));
        let adapter = SoroswapAdapterClient::new(&env, &adapter_id);

        StellarAssetClient::new(&env, &usdc).mint(&adapter_id, &(100 * STROOP));
        StellarAssetClient::new(&env, &stock).mint(&router_id, &(100 * STROOP));

        let mut path = Vec::new(&env);
        path.push_back(usdc.clone());
        path.push_back(stock.clone());

        let route = SoroswapRouteData {
            path,
            amount_out_min: 40 * STROOP,
            deadline: 1_750_003_600,
        };
        let out = adapter.execute_route(&stock, &(100 * STROOP), &recipient, &route.to_xdr(&env));
        assert_eq!(out, 50 * STROOP);
        assert_eq!(token::Client::new(&env, &stock).balance(&recipient), 50 * STROOP);
    }

    #[test]
    fn test_admin_mutators_enforce_exact_env_auths() {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let router_a = Address::generate(&env);
        let router_b = Address::generate(&env);
        let new_admin = Address::generate(&env);

        let adapter_id = env.register(SoroswapAdapter, (&admin, &router_a));
        let adapter = SoroswapAdapterClient::new(&env, &adapter_id);

        adapter.set_soroswap_router(&router_b);
        assert_eq!(
            env.auths(),
            std::vec![(
                admin.clone(),
                AuthorizedInvocation {
                    function: AuthorizedFunction::Contract((
                        adapter_id.clone(),
                        Symbol::new(&env, "set_soroswap_router"),
                        (router_b.clone(),).into_val(&env),
                    )),
                    sub_invocations: std::vec![],
                }
            )]
        );
        assert_eq!(adapter.soroswap_router(), router_b);

        adapter.set_admin(&new_admin);
        assert_eq!(
            env.auths(),
            std::vec![(
                admin.clone(),
                AuthorizedInvocation {
                    function: AuthorizedFunction::Contract((
                        adapter_id.clone(),
                        Symbol::new(&env, "set_admin"),
                        (new_admin.clone(),).into_val(&env),
                    )),
                    sub_invocations: std::vec![],
                }
            )]
        );
        assert_eq!(adapter.admin(), new_admin);
    }

    #[test]
    fn test_execute_route_rejects_invalid_inputs_and_expired_deadline() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|li| {
            li.timestamp = 2_000;
            li.sequence_number = 500;
        });

        let admin = Address::generate(&env);
        let recipient = Address::generate(&env);
        let usdc = env.register_stellar_asset_contract_v2(admin.clone()).address();
        let stock = env.register_stellar_asset_contract_v2(admin.clone()).address();
        let other = env.register_stellar_asset_contract_v2(admin.clone()).address();

        let router_id = env.register(MockSoroswapRouter, ());
        let adapter_id = env.register(SoroswapAdapter, (&admin, &router_id));
        let adapter = SoroswapAdapterClient::new(&env, &adapter_id);

        // Zero amount_in -> InvalidParams
        assert_eq!(
            adapter.try_execute_route(&stock, &0, &recipient, &Bytes::new(&env)),
            Err(Ok(SoroswapAdapterError::InvalidParams))
        );

        // Empty route_data -> InvalidRouteData
        assert_eq!(
            adapter.try_execute_route(&stock, &100, &recipient, &Bytes::new(&env)),
            Err(Ok(SoroswapAdapterError::InvalidRouteData))
        );

        // Wrong-type XDR ScVal -> InvalidRouteData
        assert_eq!(
            adapter.try_execute_route(&stock, &100, &recipient, &42u32.to_xdr(&env)),
            Err(Ok(SoroswapAdapterError::InvalidRouteData))
        );

        // Expired deadline -> DeadlineExpired
        let mut path = Vec::new(&env);
        path.push_back(usdc.clone());
        path.push_back(stock.clone());
        let expired = SoroswapRouteData {
            path: path.clone(),
            amount_out_min: 1,
            deadline: 1_999,
        };
        assert_eq!(
            adapter.try_execute_route(&stock, &100, &recipient, &expired.to_xdr(&env)),
            Err(Ok(SoroswapAdapterError::DeadlineExpired))
        );

        // Mismatched token_out -> OutputTokenMismatch
        let valid_dl = SoroswapRouteData {
            path,
            amount_out_min: 1,
            deadline: 3_000,
        };
        assert_eq!(
            adapter.try_execute_route(&other, &100, &recipient, &valid_dl.to_xdr(&env)),
            Err(Ok(SoroswapAdapterError::OutputTokenMismatch))
        );
    }
}
