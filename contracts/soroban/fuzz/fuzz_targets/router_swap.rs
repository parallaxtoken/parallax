//! Fuzzes the router's swaps: rounding must never pay out more value than was paid in.
#![no_main]

use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use parallax_router::{ParallaxRouter, ParallaxRouterClient};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

#[derive(Arbitrary, Debug)]
struct Input {
    price: u32,
    amount: u64,
    min_out: u32,
}

fuzz_target!(|i: Input| {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    let issuer = Address::generate(&env);
    let usdc = env
        .register_stellar_asset_contract_v2(issuer.clone())
        .address();
    let xlm = env.register_stellar_asset_contract_v2(issuer).address();
    let id = env.register(ParallaxRouter, (&Address::generate(&env), &usdc));
    let r = ParallaxRouterClient::new(&env, &id);
    let price = 1 + i.price as i128;
    r.set_rate(&xlm, &price);
    let user = Address::generate(&env);
    let amount = 1 + (i.amount as i128);
    StellarAssetClient::new(&env, &xlm).mint(&user, &amount);
    StellarAssetClient::new(&env, &usdc).mint(&id, &(i64::MAX as i128));

    match r.try_swap_asset_to_usdc(&user, &xlm, &amount, &(i.min_out as i128)) {
        Ok(Ok(out)) => {
            assert!(out >= i.min_out as i128 && out > 0);
            assert!(out * 10_000_000 <= amount * price);
            assert_eq!(TokenClient::new(&env, &xlm).balance(&user), 0);
            assert_eq!(TokenClient::new(&env, &usdc).balance(&user), out);
        }
        _ => {
            assert_eq!(TokenClient::new(&env, &xlm).balance(&user), amount);
            assert_eq!(TokenClient::new(&env, &usdc).balance(&user), 0);
        }
    }
});
