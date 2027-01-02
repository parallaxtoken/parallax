#![cfg(test)]
extern crate std;

use super::*;
use parallax_types::OraclePriceData;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, AuthorizedFunction, AuthorizedInvocation, Events, Ledger, MockAuth,
        MockAuthInvoke,
    },
    Event, IntoVal, Val,
};

const T0: u64 = 1_800_000_000;

/// Minimal SEP-40 feed the registry reads; lets tests set any price, age or decimals.
#[contract]
pub struct TestFeed;

#[contractimpl]
impl TestFeed {
    pub fn __constructor(env: Env, decimals: u32) {
        env.storage()
            .instance()
            .set(&symbol_short!("dec"), &decimals);
    }
    pub fn put(env: Env, asset: OracleAsset, price: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&asset, &OraclePriceData { price, timestamp });
    }
    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&symbol_short!("dec")).unwrap()
    }
    pub fn lastprice(env: Env, asset: OracleAsset) -> Option<OraclePriceData> {
        env.storage().instance().get(&asset)
    }
}

struct Setup {
    env: Env,
    id: Address,
    reg: WrapperRegistryClient<'static>,
    admin: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let id = env.register(WrapperRegistry, (&admin, None::<Address>, 0u64));
    let reg = WrapperRegistryClient::new(&env, &id);
    Setup {
        env,
        id,
        reg,
        admin,
    }
}

/// The admin alone signed exactly `fname(args)` on the registry, with nothing nested.
fn assert_admin_only(s: &Setup, fname: &str, args: soroban_sdk::Vec<Val>) {
    assert_eq!(
        s.env.auths(),
        std::vec![(
            s.admin.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    s.id.clone(),
                    Symbol::new(&s.env, fname),
                    args
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
}

fn as_attacker<'a>(
    s: &'a Setup,
    attacker: &'a Address,
    fname: &'a str,
    args: soroban_sdk::Vec<Val>,
) -> WrapperRegistryClient<'a> {
    let client = WrapperRegistryClient::new(&s.env, &s.id);
    let invoke = std::boxed::Box::leak(std::boxed::Box::new(MockAuthInvoke {
        contract: &s.id,
        fn_name: fname,
        args,
        sub_invokes: &[],
    }));
    client.mock_auths(std::boxed::Box::leak(std::boxed::Box::new([MockAuth {
        address: attacker,
        invoke,
    }])));
    client
}

#[test]
fn every_admin_call_needs_exactly_the_admin_signature_and_emits_its_event() {
    let s = setup();
    s.env.mock_all_auths();
    let token = Address::generate(&s.env);
    let router = Address::generate(&s.env);
    let oracle = Address::generate(&s.env);
    let nvda = symbol_short!("NVDA");

    s.reg.add_wrapper(&nvda, &token, &Issuer::Ondo, &false);
    assert_admin_only(
        &s,
        "add_wrapper",
        (nvda.clone(), token.clone(), Issuer::Ondo, false).into_val(&s.env),
    );
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [WrapperAdded {
            ticker: nvda.clone(),
            token: token.clone(),
            issuer: Issuer::Ondo,
            instant_only: false
        }
        .to_xdr(&s.env, &s.id)]
    );

    s.reg.set_wrapper_active(&nvda, &0, &false);
    assert_admin_only(
        &s,
        "set_wrapper_active",
        (nvda.clone(), 0u32, false).into_val(&s.env),
    );
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [WrapperStatusUpdated {
            ticker: nvda.clone(),
            index: 0,
            active: false
        }
        .to_xdr(&s.env, &s.id)]
    );

    s.reg.set_router(&router, &true);
    assert_admin_only(&s, "set_router", (router.clone(), true).into_val(&s.env));
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [RouterUpdated {
            router: router.clone(),
            allowed: true
        }
        .to_xdr(&s.env, &s.id)]
    );

    s.reg.set_token_paused(&token, &true);
    assert_admin_only(
        &s,
        "set_token_paused",
        (token.clone(), true).into_val(&s.env),
    );
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [TokenPauseUpdated {
            token: token.clone(),
            paused: true
        }
        .to_xdr(&s.env, &s.id)]
    );

    s.reg.set_custom_unit(&token, &(2 * WAD));
    assert_admin_only(
        &s,
        "set_custom_unit",
        (token.clone(), 2 * WAD).into_val(&s.env),
    );
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [CustomUnitUpdated {
            token: token.clone(),
            unit: 2 * WAD
        }
        .to_xdr(&s.env, &s.id)]
    );

    let asset = OracleAsset::Other(nvda.clone());
    s.reg.set_oracle_asset(&token, &asset);
    assert_admin_only(
        &s,
        "set_oracle_asset",
        (token.clone(), asset.clone()).into_val(&s.env),
    );
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [OracleAssetLinked {
            token: token.clone(),
            asset
        }
        .to_xdr(&s.env, &s.id)]
    );

    s.reg.set_oracle(&oracle, &600);
    assert_admin_only(&s, "set_oracle", (oracle.clone(), 600u64).into_val(&s.env));
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [OracleConfigured {
            oracle,
            max_age: 600
        }
        .to_xdr(&s.env, &s.id)]
    );

    s.reg.clear_custom_unit(&token);
    assert_admin_only(&s, "clear_custom_unit", (token.clone(),).into_val(&s.env));

    let next = Address::generate(&s.env);
    s.reg.set_admin(&next);
    assert_admin_only(&s, "set_admin", (next.clone(),).into_val(&s.env));
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [RegistryAdminUpdated {
            new_admin: next.clone()
        }
        .to_xdr(&s.env, &s.id)]
    );
    assert_eq!(s.reg.admin(), next);
}

#[test]
fn a_stranger_cannot_call_any_admin_function() {
    let s = setup();
    let attacker = Address::generate(&s.env);
    let token = Address::generate(&s.env);
    let nvda = symbol_short!("NVDA");
    let e = &s.env;

    assert!(as_attacker(
        &s,
        &attacker,
        "add_wrapper",
        (nvda.clone(), token.clone(), Issuer::Ondo, false).into_val(e)
    )
    .try_add_wrapper(&nvda, &token, &Issuer::Ondo, &false)
    .is_err());
    assert!(as_attacker(
        &s,
        &attacker,
        "set_router",
        (token.clone(), true).into_val(e)
    )
    .try_set_router(&token, &true)
    .is_err());
    assert!(as_attacker(
        &s,
        &attacker,
        "set_token_paused",
        (token.clone(), true).into_val(e)
    )
    .try_set_token_paused(&token, &true)
    .is_err());
    assert!(
        as_attacker(&s, &attacker, "set_admin", (attacker.clone(),).into_val(e))
            .try_set_admin(&attacker)
            .is_err()
    );
    assert!(as_attacker(
        &s,
        &attacker,
        "set_oracle",
        (attacker.clone(), 60u64).into_val(e)
    )
    .try_set_oracle(&attacker, &60)
    .is_err());
    let hash = BytesN::from_array(e, &[7u8; 32]);
    assert!(
        as_attacker(&s, &attacker, "upgrade", (hash.clone(),).into_val(e))
            .try_upgrade(&hash)
            .is_err()
    );
    // Nothing changed.
    assert_eq!(s.reg.admin(), s.admin);
    assert_eq!(s.reg.wrapper_count(&nvda), 0);
    assert!(!s.reg.is_router(&token));
}

#[test]
fn bad_inputs_are_refused_with_named_errors() {
    let s = setup();
    s.env.mock_all_auths();
    let token = Address::generate(&s.env);
    let unknown = Address::generate(&s.env);
    let nvda = symbol_short!("NVDA");

    assert_eq!(
        s.reg.try_set_oracle(&token, &0),
        Err(Ok(ParallaxError::InvalidParams))
    );
    assert_eq!(
        s.reg.try_set_wrapper_active(&nvda, &0, &true),
        Err(Ok(ParallaxError::TickerNotFound))
    );
    s.reg.add_wrapper(&nvda, &token, &Issuer::BStocks, &true);
    assert_eq!(
        s.reg.try_set_wrapper_active(&nvda, &5, &true),
        Err(Ok(ParallaxError::IndexOutOfBounds))
    );
    assert_eq!(
        s.reg.try_wrapper_at(&nvda, &5),
        Err(Ok(ParallaxError::IndexOutOfBounds))
    );
    assert_eq!(
        s.reg.try_set_custom_unit(&token, &0),
        Err(Ok(ParallaxError::InvalidUnit))
    );
    assert_eq!(
        s.reg.try_set_custom_unit(&token, &-1),
        Err(Ok(ParallaxError::InvalidUnit))
    );
    assert_eq!(
        s.reg.try_set_custom_unit(&unknown, &WAD),
        Err(Ok(ParallaxError::UnknownWrapper))
    );
    assert_eq!(
        s.reg
            .try_set_oracle_asset(&unknown, &OracleAsset::Other(nvda.clone())),
        Err(Ok(ParallaxError::UnknownWrapper))
    );
    assert_eq!(
        s.reg.try_shares_per_token(&unknown),
        Err(Ok(ParallaxError::UnknownWrapper))
    );
}

#[test]
fn wrapper_storage_lives_past_the_ttl_threshold() {
    let s = setup();
    s.env.mock_all_auths();
    let token = Address::generate(&s.env);
    let nvda = symbol_short!("NVDA");
    s.reg.add_wrapper(&nvda, &token, &Issuer::Ondo, &false);
    let (list_ttl, known_ttl, inst_ttl) = s.env.as_contract(&s.id, || {
        (
            s.env
                .storage()
                .persistent()
                .get_ttl(&RegistryDataKey::Wrapper(nvda.clone())),
            s.env
                .storage()
                .persistent()
                .get_ttl(&RegistryDataKey::Known(token.clone())),
            s.env.storage().instance().get_ttl(),
        )
    });
    assert!(list_ttl >= PERSISTENT_TTL_THRESHOLD);
    assert!(known_ttl >= PERSISTENT_TTL_THRESHOLD);
    assert!(inst_ttl >= INSTANCE_TTL_THRESHOLD);
}

#[test]
fn share_multiplier_follows_override_then_oracle_then_parity() {
    let s = setup();
    s.env.mock_all_auths();
    let token = Address::generate(&s.env);
    let nvda = symbol_short!("NVDA");
    let asset = OracleAsset::Other(nvda.clone());
    s.reg.add_wrapper(&nvda, &token, &Issuer::Ondo, &false);

    // No oracle, no override: 1 token = 1 share.
    assert_eq!(s.reg.shares_per_token(&token), WAD);

    // A 7-decimal SEP-40 feed: 1.05 shares per token becomes 1.05e18.
    let feed_id = s.env.register(TestFeed, (7u32,));
    let feed = TestFeedClient::new(&s.env, &feed_id);
    s.reg.set_oracle(&feed_id, &3_600);
    s.reg.set_oracle_asset(&token, &asset);
    feed.put(&asset, &10_500_000, &T0);
    assert_eq!(s.reg.shares_per_token(&token), 1_050_000_000_000_000_000);

    // An explicit override wins over the feed, and clearing it returns to the feed.
    s.reg.set_custom_unit(&token, &(3 * WAD));
    assert_eq!(s.reg.shares_per_token(&token), 3 * WAD);
    s.reg.clear_custom_unit(&token);
    assert_eq!(s.reg.shares_per_token(&token), 1_050_000_000_000_000_000);
}

#[test]
fn oracle_reads_fail_closed() {
    let s = setup();
    s.env.mock_all_auths();
    let token = Address::generate(&s.env);
    let nvda = symbol_short!("NVDA");
    let asset = OracleAsset::Other(nvda.clone());
    s.reg.add_wrapper(&nvda, &token, &Issuer::Ondo, &false);
    let feed_id = s.env.register(TestFeed, (7u32,));
    let feed = TestFeedClient::new(&s.env, &feed_id);
    s.reg.set_oracle(&feed_id, &600);
    s.reg.set_oracle_asset(&token, &asset);

    // Missing price.
    assert_eq!(
        s.reg.try_shares_per_token(&token),
        Err(Ok(ParallaxError::OraclePriceMissing))
    );
    // Zero and negative prices.
    feed.put(&asset, &0, &T0);
    assert_eq!(
        s.reg.try_shares_per_token(&token),
        Err(Ok(ParallaxError::OraclePriceNonPositive))
    );
    feed.put(&asset, &-5, &T0);
    assert_eq!(
        s.reg.try_shares_per_token(&token),
        Err(Ok(ParallaxError::OraclePriceNonPositive))
    );
    // One second past the allowed age is stale; exactly at the limit is accepted.
    feed.put(&asset, &10_000_000, &(T0 - 601));
    assert_eq!(
        s.reg.try_shares_per_token(&token),
        Err(Ok(ParallaxError::OraclePriceStale))
    );
    feed.put(&asset, &10_000_000, &(T0 - 600));
    assert_eq!(s.reg.shares_per_token(&token), WAD);

    // A feed with more than 18 decimals is refused.
    let wide_id = s.env.register(TestFeed, (19u32,));
    TestFeedClient::new(&s.env, &wide_id).put(&asset, &10_000_000, &T0);
    s.reg.set_oracle(&wide_id, &600);
    assert_eq!(
        s.reg.try_shares_per_token(&token),
        Err(Ok(ParallaxError::UnsupportedDecimals))
    );
}

#[contract]
pub struct MockRwaCompliance;

#[contractimpl]
impl MockRwaCompliance {
    pub fn set_verified(env: Env, wallet: Address, ok: bool) {
        env.storage().persistent().set(&wallet, &ok);
    }

    pub fn is_verified(env: Env, wallet: Address) -> bool {
        env.storage().persistent().get(&wallet).unwrap_or(false)
    }
}

#[test]
fn rwa_meta_and_eligibility_gate_enforce_admin_auth_and_compliance_registry() {
    let s = setup();
    s.env.mock_all_auths();
    let token = Address::generate(&s.env);
    let alice = Address::generate(&s.env);
    let comp_id = s.env.register(MockRwaCompliance, ());
    let comp = MockRwaComplianceClient::new(&s.env, &comp_id);
    let cusip = BytesN::from_array(&s.env, b"67066G104");

    // Unknown token is rejected
    let meta = RwaWrapperMeta {
        asset_class: AssetClass::Equity,
        requires_auth: true,
        cusip: cusip.clone(),
        compliance_registry: Some(comp_id.clone()),
    };
    assert_eq!(
        s.reg.try_set_rwa_meta(&token, &meta),
        Err(Ok(ParallaxError::UnknownWrapper))
    );

    s.reg
        .add_wrapper(&symbol_short!("NVDA"), &token, &Issuer::Ondo, &false);
    s.reg.set_rwa_meta(&token, &meta);
    assert_admin_only(
        &s,
        "set_rwa_meta",
        (token.clone(), meta.clone()).into_val(&s.env),
    );
    assert_eq!(s.reg.rwa_meta(&token), Some(meta));

    // Unverified wallet -> ineligible
    assert!(!s.reg.is_eligible(&token, &alice));
    // Verified wallet -> eligible
    comp.set_verified(&alice, &true);
    assert!(s.reg.is_eligible(&token, &alice));
    // Paused token -> ineligible even for verified wallet
    s.reg.set_token_paused(&token, &true);
    assert!(!s.reg.is_eligible(&token, &alice));
}
