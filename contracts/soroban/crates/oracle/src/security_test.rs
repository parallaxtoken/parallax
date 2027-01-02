extern crate std;

use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, AuthorizedFunction, AuthorizedInvocation, Events, Ledger, MockAuth,
        MockAuthInvoke,
    },
    vec, Event, IntoVal, Symbol, Val,
};

const T0: u64 = 1_800_000_000;

fn setup() -> (Env, Address, ParallaxOracleClient<'static>, Address) {
    let env = Env::default();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let id = env.register(ParallaxOracle, (&admin, &7u32));
    let client = ParallaxOracleClient::new(&env, &id);
    (env, id, client, admin)
}

fn only_admin(env: &Env, admin: &Address, id: &Address, f: &str, args: soroban_sdk::Vec<Val>) {
    assert_eq!(
        env.auths(),
        std::vec![(
            admin.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((id.clone(), Symbol::new(env, f), args)),
                sub_invocations: std::vec![],
            }
        )]
    );
}

#[test]
fn admin_calls_have_exact_auth_and_events() {
    let (env, id, o, admin) = setup();
    env.mock_all_auths();
    let nvda = OracleAsset::Other(symbol_short!("NVDA"));

    o.set_price(&nvda, &1_350_000_000, &0);
    only_admin(
        &env,
        &admin,
        &id,
        "set_price",
        (nvda.clone(), 1_350_000_000i128, 0u64).into_val(&env),
    );
    assert_eq!(
        env.events().all().filter_by_contract(&id),
        [OraclePriceUpdated {
            asset: nvda.clone(),
            price: 1_350_000_000,
            timestamp: T0
        }
        .to_xdr(&env, &id)]
    );
    let ttl = env.as_contract(&id, || {
        (
            env.storage()
                .persistent()
                .get_ttl(&OracleDataKey::Price(nvda.clone())),
            env.storage().instance().get_ttl(),
        )
    });
    assert!(ttl.0 >= PERSISTENT_TTL_THRESHOLD && ttl.1 >= INSTANCE_TTL_THRESHOLD);

    let feeds = vec![&env, Address::generate(&env), Address::generate(&env)];
    o.configure_guard(&nvda, &feeds, &300, &250);
    only_admin(
        &env,
        &admin,
        &id,
        "configure_guard",
        (nvda.clone(), feeds.clone(), 300u64, 250u32).into_val(&env),
    );
    assert_eq!(
        env.events().all().filter_by_contract(&id),
        [OracleGuardConfigured {
            asset: nvda,
            feed_count: 2,
            max_age_secs: 300,
            max_deviation_bps: 250
        }
        .to_xdr(&env, &id)]
    );

    let next = Address::generate(&env);
    o.set_admin(&next);
    only_admin(
        &env,
        &admin,
        &id,
        "set_admin",
        (next.clone(),).into_val(&env),
    );
    assert_eq!(o.admin(), next);
}

#[test]
fn a_stranger_cannot_post_prices_or_take_over() {
    let (env, id, o, admin) = setup();
    let attacker = Address::generate(&env);
    let nvda = OracleAsset::Other(symbol_short!("NVDA"));
    let args: soroban_sdk::Vec<Val> = (nvda.clone(), 1i128, 0u64).into_val(&env);
    assert!(o
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &id,
                fn_name: "set_price",
                args,
                sub_invokes: &[]
            },
        }])
        .try_set_price(&nvda, &1, &0)
        .is_err());
    let args: soroban_sdk::Vec<Val> = (attacker.clone(),).into_val(&env);
    assert!(o
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &id,
                fn_name: "set_admin",
                args,
                sub_invokes: &[]
            },
        }])
        .try_set_admin(&attacker)
        .is_err());
    assert_eq!(o.admin(), admin);
    assert_eq!(o.lastprice(&nvda), None);
}

#[test]
fn bad_prices_and_guard_settings_are_refused() {
    let (env, _id, o, _admin) = setup();
    env.mock_all_auths();
    let nvda = OracleAsset::Other(symbol_short!("NVDA"));
    assert_eq!(
        o.try_set_price(&nvda, &0, &0),
        Err(Ok(ParallaxError::OraclePriceNonPositive))
    );
    assert_eq!(
        o.try_set_price(&nvda, &-1, &0),
        Err(Ok(ParallaxError::OraclePriceNonPositive))
    );
    // A price dated in the future would never go stale.
    assert_eq!(
        o.try_set_price(&nvda, &1, &(T0 + 1)),
        Err(Ok(ParallaxError::InvalidParams))
    );

    let one = vec![&env, Address::generate(&env)];
    assert_eq!(
        o.try_configure_guard(&nvda, &one, &300, &250),
        Err(Ok(ParallaxError::InvalidParams))
    );
    let six = vec![
        &env,
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
        Address::generate(&env),
    ];
    assert_eq!(
        o.try_configure_guard(&nvda, &six, &300, &250),
        Err(Ok(ParallaxError::InvalidParams))
    );
    let two = vec![&env, Address::generate(&env), Address::generate(&env)];
    assert_eq!(
        o.try_configure_guard(&nvda, &two, &0, &250),
        Err(Ok(ParallaxError::InvalidParams))
    );
    assert_eq!(
        o.try_configure_guard(&nvda, &two, &300, &0),
        Err(Ok(ParallaxError::InvalidParams))
    );
    assert_eq!(
        o.try_configure_guard(&nvda, &two, &300, &5_001),
        Err(Ok(ParallaxError::InvalidParams))
    );
    assert_eq!(
        o.try_guarded_median_price(&nvda),
        Err(Ok(ParallaxError::OraclePriceMissing))
    );
}

#[test]
fn guard_ignores_future_dated_feed_reads() {
    let (env, _id, guard, admin) = setup();
    env.mock_all_auths();
    let nvda = OracleAsset::Other(symbol_short!("NVDA"));
    let f1 = env.register(ParallaxOracle, (&admin, &7u32));
    let f2 = env.register(ParallaxOracle, (&admin, &7u32));
    let f3 = env.register(ParallaxOracle, (&admin, &7u32));
    ParallaxOracleClient::new(&env, &f1).set_price(&nvda, &1_000_000_000, &T0);
    ParallaxOracleClient::new(&env, &f2).set_price(&nvda, &1_010_000_000, &T0);
    ParallaxOracleClient::new(&env, &f3).set_price(&nvda, &1_020_000_000, &T0);
    guard.configure_guard(&nvda, &vec![&env, f1, f2, f3.clone()], &300, &250);
    assert_eq!(guard.guarded_median_price(&nvda).sources_used, 3);

    // The ledger moves back in time relative to one feed: its read is now far in the future.
    env.ledger().set_timestamp(T0 - 1_000);
    assert_eq!(
        guard.try_guarded_median_price(&nvda),
        Err(Ok(ParallaxError::InsufficientOracleSources))
    );
}
