//! Randomized checks that rounding in the router never pays out more than it takes in.
extern crate std;

use super::*;
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig},
    token::StellarAssetClient,
    token::TokenClient,
};

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    /// A round trip XLM -> USDC -> XLM never returns more XLM than it started with,
    /// and each leg pays out no more value than it took in.
    #[test]
    fn a_round_trip_never_gains(
        price in 1i128..=1_000_000_000i128,
        xlm_in in 1i128..=10_000_000_000_000i128,
    ) {
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.mock_all_auths();
        let issuer = Address::generate(&env);
        let usdc = env.register_stellar_asset_contract_v2(issuer.clone()).address();
        let xlm = env.register_stellar_asset_contract_v2(issuer).address();
        let id = env.register(ParallaxRouter, (&Address::generate(&env), &usdc));
        let r = ParallaxRouterClient::new(&env, &id);
        r.set_rate(&xlm, &price);
        let user = Address::generate(&env);
        StellarAssetClient::new(&env, &xlm).mint(&user, &xlm_in);
        StellarAssetClient::new(&env, &xlm).mint(&id, &i64::MAX.into());
        StellarAssetClient::new(&env, &usdc).mint(&id, &i64::MAX.into());

        let Ok(Ok(usdc_out)) = r.try_swap_asset_to_usdc(&user, &xlm, &xlm_in, &0) else {
            // Refused (dust that rounds to zero): nothing moved.
            prop_assert_eq!(TokenClient::new(&env, &xlm).balance(&user), xlm_in);
            return Ok(());
        };
        prop_assert!(usdc_out * 10_000_000 <= xlm_in * price);
        let back = r.try_swap_usdc_to_asset(&user, &xlm, &usdc_out, &0);
        let final_xlm = TokenClient::new(&env, &xlm).balance(&user);
        match back {
            Ok(Ok(x)) => {
                prop_assert!(x * price <= usdc_out * 10_000_000);
                prop_assert!(final_xlm <= xlm_in);
            }
            _ => prop_assert_eq!(final_xlm, 0),
        }
    }
}
