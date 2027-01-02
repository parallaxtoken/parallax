#![no_std]

use parallax_types::{
    pow10_i128, ParallaxError, INSTANCE_TTL_EXTEND_TO, INSTANCE_TTL_THRESHOLD,
    PERSISTENT_TTL_EXTEND_TO, PERSISTENT_TTL_THRESHOLD,
};
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, token, xdr::FromXdr, Address, Bytes,
    BytesN, Env,
};

#[contracttype]
#[derive(Clone)]
pub enum RouterDataKey {
    Admin,
    Usdc,
    /// Price in USDC base units (7-dec stroops) per 1.0 whole stock token.
    /// Example: $150.00/token -> 1_500_000_000 stroops.
    TokenPriceUsdc(Address),
    /// The one contract (the order book) allowed to call `execute_route`.
    RouteCaller,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouterRateUpdated {
    #[topic]
    pub stock_token: Address,
    pub price_usdc_stroops: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteExecuted {
    #[topic]
    pub token_out: Address,
    #[topic]
    pub recipient: Address,
    pub amount_in: i128,
    pub amount_out: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StockReversedToXlm {
    #[topic]
    pub user: Address,
    #[topic]
    pub stock_token: Address,
    pub stock_burned: i128,
    pub usdc_value: i128,
    pub xlm_out: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteCallerUpdated {
    #[topic]
    pub caller: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouterUpgraded {
    pub new_wasm_hash: BytesN<32>,
}

#[contract]
pub struct ParallaxRouter;

impl ParallaxRouter {
    fn extend_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    fn require_admin(env: &Env) -> Address {
        let admin: Address = env
            .storage()
            .instance()
            .get(&RouterDataKey::Admin)
            .expect("admin missing");
        admin.require_auth();
        Self::extend_instance(env);
        admin
    }
}

#[contractimpl]
impl ParallaxRouter {
    /// Atomic CAP-0058 constructor.
    pub fn __constructor(env: Env, admin: Address, usdc: Address) {
        env.storage().instance().set(&RouterDataKey::Admin, &admin);
        env.storage().instance().set(&RouterDataKey::Usdc, &usdc);
        Self::extend_instance(&env);
    }

    pub fn admin(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&RouterDataKey::Admin)
            .expect("admin missing")
    }

    pub fn usdc(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&RouterDataKey::Usdc)
            .expect("usdc missing")
    }

    /// Configure on-chain quote price in USDC base units per 1 whole stock token (e.g., 150 * 10^7 for $150).
    pub fn set_rate(
        env: Env,
        stock_token: Address,
        price_usdc_stroops: i128,
    ) -> Result<(), ParallaxError> {
        Self::require_admin(&env);
        if price_usdc_stroops <= 0 {
            return Err(ParallaxError::InvalidParams);
        }
        let key = RouterDataKey::TokenPriceUsdc(stock_token.clone());
        env.storage().persistent().set(&key, &price_usdc_stroops);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);

        RouterRateUpdated {
            stock_token,
            price_usdc_stroops,
        }
        .publish(&env);
        Ok(())
    }

    /// Names the one contract (the order book) allowed to call `execute_route`.
    pub fn set_route_caller(env: Env, caller: Address) {
        Self::require_admin(&env);
        env.storage().instance().set(&RouterDataKey::RouteCaller, &caller);
        RouteCallerUpdated { caller }.publish(&env);
    }

    pub fn route_caller(env: Env) -> Option<Address> {
        env.storage().instance().get(&RouterDataKey::RouteCaller)
    }

    pub fn get_rate(env: Env, stock_token: Address) -> Option<i128> {
        env.storage()
            .persistent()
            .get(&RouterDataKey::TokenPriceUsdc(stock_token))
    }

    /// Implements `SwapRouterTrait::execute_route` invoked by `ParallaxBook::fill`.
    /// - Buy path (`token_out != usdc`): `amount_in` is USDC base units -> delivers stock tokens to `recipient`.
    /// - Sell path (`token_out == usdc`): `amount_in` is stock token units, `route_data` holds XDR-encoded `stock_token` Address -> delivers USDC to `recipient`.
    ///
    /// Pays out of the router's inventory for funds the caller already sent, so only the
    /// configured route caller (the order book, as direct invoker) may call it. Fails closed
    /// when no caller is configured.
    pub fn execute_route(
        env: Env,
        token_out: Address,
        amount_in: i128,
        recipient: Address,
        route_data: Bytes,
    ) -> Result<i128, ParallaxError> {
        let caller: Address = env
            .storage()
            .instance()
            .get(&RouterDataKey::RouteCaller)
            .ok_or(ParallaxError::RouterNotAllowlisted)?;
        caller.require_auth();
        Self::extend_instance(&env);
        if amount_in <= 0 {
            return Err(ParallaxError::InvalidParams);
        }

        let usdc_addr: Address = env
            .storage()
            .instance()
            .get(&RouterDataKey::Usdc)
            .expect("usdc missing");
        let me = env.current_contract_address();

        let amount_out = if token_out != usdc_addr {
            // BUY: amount_in (USDC stroops) -> stock token units
            let price_usdc: i128 = env
                .storage()
                .persistent()
                .get(&RouterDataKey::TokenPriceUsdc(token_out.clone()))
                .ok_or(ParallaxError::UnknownWrapper)?;
            if price_usdc <= 0 {
                return Err(ParallaxError::InvalidParams);
            }
            let stock_client = token::Client::new(&env, &token_out);
            let stock_scale = pow10_i128(stock_client.decimals())?;
            let out = amount_in
                .checked_mul(stock_scale)
                .ok_or(ParallaxError::MathOverflow)?
                .checked_div(price_usdc)
                .ok_or(ParallaxError::MathOverflow)?;
            if out <= 0 {
                return Err(ParallaxError::ShareFloorNotMet);
            }
            stock_client.transfer(&me, &recipient, &out);
            out
        } else {
            // SELL: amount_in (stock token units) -> USDC stroops
            let stock_token = Address::from_xdr(&env, &route_data)
                .map_err(|_| ParallaxError::InvalidParams)?;
            let price_usdc: i128 = env
                .storage()
                .persistent()
                .get(&RouterDataKey::TokenPriceUsdc(stock_token.clone()))
                .ok_or(ParallaxError::UnknownWrapper)?;
            if price_usdc <= 0 {
                return Err(ParallaxError::InvalidParams);
            }
            let stock_client = token::Client::new(&env, &stock_token);
            let stock_scale = pow10_i128(stock_client.decimals())?;
            let out = amount_in
                .checked_mul(price_usdc)
                .ok_or(ParallaxError::MathOverflow)?
                .checked_div(stock_scale)
                .ok_or(ParallaxError::MathOverflow)?;
            if out <= 0 {
                return Err(ParallaxError::SellFloorNotMet);
            }
            let usdc_client = token::Client::new(&env, &usdc_addr);
            usdc_client.transfer(&me, &recipient, &out);
            out
        };

        RouteExecuted {
            token_out,
            recipient,
            amount_in,
            amount_out,
        }
        .publish(&env);

        Ok(amount_out)
    }

    /// Swap an input asset (such as native XLM SAC) into USDC at the configured `TokenPriceUsdc` rate.
    /// Allows users starting with XLM to convert directly into USDC before calling `ParallaxCctpEntry`.
    pub fn swap_asset_to_usdc(
        env: Env,
        user: Address,
        asset_in: Address,
        amount_in: i128,
        min_usdc_out: i128,
    ) -> Result<i128, ParallaxError> {
        user.require_auth();
        Self::extend_instance(&env);
        if amount_in <= 0 || min_usdc_out < 0 {
            return Err(ParallaxError::InvalidParams);
        }

        let usdc_addr: Address = env
            .storage()
            .instance()
            .get(&RouterDataKey::Usdc)
            .expect("usdc missing");
        if asset_in == usdc_addr {
            return Err(ParallaxError::InvalidParams);
        }

        let price_usdc: i128 = env
            .storage()
            .persistent()
            .get(&RouterDataKey::TokenPriceUsdc(asset_in.clone()))
            .ok_or(ParallaxError::UnknownWrapper)?;
        if price_usdc <= 0 {
            return Err(ParallaxError::InvalidParams);
        }

        let in_client = token::Client::new(&env, &asset_in);
        let in_scale = pow10_i128(in_client.decimals())?;
        let usdc_out = amount_in
            .checked_mul(price_usdc)
            .ok_or(ParallaxError::MathOverflow)?
            .checked_div(in_scale)
            .ok_or(ParallaxError::MathOverflow)?;

        if usdc_out < min_usdc_out || usdc_out <= 0 {
            return Err(ParallaxError::SellFloorNotMet);
        }

        let me = env.current_contract_address();
        in_client.transfer(&user, &me, &amount_in);
        token::Client::new(&env, &usdc_addr).transfer(&me, &user, &usdc_out);

        RouteExecuted {
            token_out: usdc_addr,
            recipient: user,
            amount_in,
            amount_out: usdc_out,
        }
        .publish(&env);

        Ok(usdc_out)
    }

    /// Reverse swap: converts USDC into an output asset (such as native XLM SAC) at the configured
    /// `TokenPriceUsdc` rate with strict slippage floor enforcement.
    pub fn swap_usdc_to_asset(
        env: Env,
        user: Address,
        asset_out: Address,
        amount_usdc_in: i128,
        min_asset_out: i128,
    ) -> Result<i128, ParallaxError> {
        user.require_auth();
        Self::extend_instance(&env);
        if amount_usdc_in <= 0 || min_asset_out < 0 {
            return Err(ParallaxError::InvalidParams);
        }

        let usdc_addr: Address = env
            .storage()
            .instance()
            .get(&RouterDataKey::Usdc)
            .expect("usdc missing");
        if asset_out == usdc_addr {
            return Err(ParallaxError::InvalidParams);
        }

        let price_usdc: i128 = env
            .storage()
            .persistent()
            .get(&RouterDataKey::TokenPriceUsdc(asset_out.clone()))
            .ok_or(ParallaxError::UnknownWrapper)?;
        if price_usdc <= 0 {
            return Err(ParallaxError::InvalidParams);
        }

        let out_client = token::Client::new(&env, &asset_out);
        let out_scale = pow10_i128(out_client.decimals())?;
        let asset_out_amt = amount_usdc_in
            .checked_mul(out_scale)
            .ok_or(ParallaxError::MathOverflow)?
            .checked_div(price_usdc)
            .ok_or(ParallaxError::MathOverflow)?;

        if asset_out_amt < min_asset_out || asset_out_amt <= 0 {
            return Err(ParallaxError::SellFloorNotMet);
        }

        let me = env.current_contract_address();
        token::Client::new(&env, &usdc_addr).transfer(&user, &me, &amount_usdc_in);
        out_client.transfer(&me, &user, &asset_out_amt);

        RouteExecuted {
            token_out: asset_out,
            recipient: user,
            amount_in: amount_usdc_in,
            amount_out: asset_out_amt,
        }
        .publish(&env);

        Ok(asset_out_amt)
    }

    /// Atomic two-hop reverse leg: user surrenders/burns a tokenized stock and receives native XLM SAC
    /// directly in one transaction, priced through configured USDC valuation rates with `min_xlm_out` protection.
    pub fn burn_stock_to_xlm(
        env: Env,
        user: Address,
        stock_token: Address,
        xlm_token: Address,
        stock_amount_in: i128,
        min_xlm_out: i128,
    ) -> Result<i128, ParallaxError> {
        user.require_auth();
        Self::extend_instance(&env);
        if stock_amount_in <= 0 || min_xlm_out < 0 || stock_token == xlm_token {
            return Err(ParallaxError::InvalidParams);
        }

        let stock_price_usdc: i128 = env
            .storage()
            .persistent()
            .get(&RouterDataKey::TokenPriceUsdc(stock_token.clone()))
            .ok_or(ParallaxError::UnknownWrapper)?;
        let xlm_price_usdc: i128 = env
            .storage()
            .persistent()
            .get(&RouterDataKey::TokenPriceUsdc(xlm_token.clone()))
            .ok_or(ParallaxError::UnknownWrapper)?;
        if stock_price_usdc <= 0 || xlm_price_usdc <= 0 {
            return Err(ParallaxError::InvalidParams);
        }

        let stock_client = token::Client::new(&env, &stock_token);
        let xlm_client = token::Client::new(&env, &xlm_token);
        let stock_scale = pow10_i128(stock_client.decimals())?;
        let xlm_scale = pow10_i128(xlm_client.decimals())?;

        let usdc_value = stock_amount_in
            .checked_mul(stock_price_usdc)
            .ok_or(ParallaxError::MathOverflow)?
            .checked_div(stock_scale)
            .ok_or(ParallaxError::MathOverflow)?;
        let xlm_out = usdc_value
            .checked_mul(xlm_scale)
            .ok_or(ParallaxError::MathOverflow)?
            .checked_div(xlm_price_usdc)
            .ok_or(ParallaxError::MathOverflow)?;

        if xlm_out < min_xlm_out || xlm_out <= 0 {
            return Err(ParallaxError::SellFloorNotMet);
        }

        let me = env.current_contract_address();
        stock_client.transfer(&user, &me, &stock_amount_in);
        xlm_client.transfer(&me, &user, &xlm_out);

        StockReversedToXlm {
            user,
            stock_token,
            stock_burned: stock_amount_in,
            usdc_value,
            xlm_out,
        }
        .publish(&env);

        Ok(xlm_out)
    }

    /// Admin-only inventory withdrawal for Testnet liquidity rebalancing.
    pub fn withdraw(env: Env, token_addr: Address, to: Address, amount: i128) -> Result<(), ParallaxError> {
        Self::require_admin(&env);
        if amount <= 0 {
            return Err(ParallaxError::InvalidParams);
        }
        token::Client::new(&env, &token_addr).transfer(&env.current_contract_address(), &to, &amount);
        Ok(())
    }

    /// SEP-49 gated upgrade.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        Self::require_admin(&env);
        env.deployer()
            .update_current_contract(soroban_sdk::ContractExecutable::Wasm(new_wasm_hash.clone()));
        RouterUpgraded { new_wasm_hash }.publish(&env);
    }
}

#[cfg(test)]
mod security_test;
#[cfg(test)]
mod prop_test;

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;
    use soroban_sdk::{
        testutils::Address as _,
        token::{StellarAssetClient, TokenClient},
        Env,
    };

    #[test]
    fn reverse_stock_burn_to_xlm_and_usdc_to_xlm_enforces_slippage_floor() {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let user = Address::generate(&env);
        let token_admin = Address::generate(&env);

        let usdc_id = env.register_stellar_asset_contract_v2(token_admin.clone()).address();
        let xlm_id = env.register_stellar_asset_contract_v2(token_admin.clone()).address();
        let nvda_id = env.register_stellar_asset_contract_v2(token_admin.clone()).address();

        let router_id = env.register(ParallaxRouter, (&admin, &usdc_id));
        let client = ParallaxRouterClient::new(&env, &router_id);

        // NVDA = $140.00 (1_400_000_000 stroops), XLM = $0.14 (1_400_000 stroops) => 1 NVDA = 1,000 XLM
        client.set_rate(&nvda_id, &1_400_000_000);
        client.set_rate(&xlm_id, &1_400_000);

        // Seed router with XLM liquidity and user with 0.25 NVDA + 14 USDC
        StellarAssetClient::new(&env, &xlm_id).mint(&router_id, &50_000_000_000); // 5,000 XLM
        StellarAssetClient::new(&env, &nvda_id).mint(&user, &2_500_000); // 0.25 NVDA
        StellarAssetClient::new(&env, &usdc_id).mint(&user, &140_000_000); // $14 USDC

        // 1. Reverse burn 0.25 NVDA -> expects 250 XLM (2_500_000_000 stroops)
        let xlm_out = client.burn_stock_to_xlm(&user, &nvda_id, &xlm_id, &2_500_000, &2_450_000_000);
        assert_eq!(xlm_out, 2_500_000_000);
        assert_eq!(TokenClient::new(&env, &xlm_id).balance(&user), 2_500_000_000);
        assert_eq!(TokenClient::new(&env, &nvda_id).balance(&user), 0);

        // 2. Unmet min_xlm_out reverts cleanly
        StellarAssetClient::new(&env, &nvda_id).mint(&user, &1_000_000);
        assert_eq!(
            client.try_burn_stock_to_xlm(&user, &nvda_id, &xlm_id, &1_000_000, &9_999_000_000),
            Err(Ok(ParallaxError::SellFloorNotMet))
        );

        // 3. Direct USDC -> XLM reverse leg ($14 -> 100 XLM)
        let xlm_from_usdc = client.swap_usdc_to_asset(&user, &xlm_id, &140_000_000, &990_000_000);
        assert_eq!(xlm_from_usdc, 1_000_000_000);
        assert_eq!(TokenClient::new(&env, &xlm_id).balance(&user), 3_500_000_000);
    }
}
