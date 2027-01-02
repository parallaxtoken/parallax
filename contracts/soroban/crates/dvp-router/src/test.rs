#![cfg(test)]

use super::*;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{storage::Persistent, Address as _, Events, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, Event,
};

const T0: u64 = 1_800_000_000;
const STROOP: i128 = 10_000_000;

#[contract]
pub struct MockComplianceRegistry;

#[contractimpl]
impl MockComplianceRegistry {
    pub fn set_verified(env: Env, wallet: Address, verified: bool) {
        env.storage().persistent().set(&wallet, &verified);
    }

    pub fn is_verified(env: Env, wallet: Address) -> bool {
        env.storage().persistent().get(&wallet).unwrap_or(false)
    }
}

fn cusip(env: &Env, s: &[u8; 9]) -> BytesN<9> {
    BytesN::from_array(env, s)
}

#[test]
fn atomic_dvp_buy_settles_directly_with_zero_contract_custody_and_enforces_price_and_floor() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = T0);

    let admin = Address::generate(&env);
    let buyer = Address::generate(&env);
    let maker = Address::generate(&env);

    let usdc_id = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let nvda_id = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let router_id = env.register(ParallaxDvpRouter, (&admin, &usdc_id));
    let router = ParallaxDvpRouterClient::new(&env, &router_id);

    StellarAssetClient::new(&env, &usdc_id).mint(&buyer, &(500 * STROOP));
    StellarAssetClient::new(&env, &nvda_id).mint(&maker, &(10 * STROOP));

    router.register_asset(
        &nvda_id,
        &DvpAssetConfig {
            ticker: symbol_short!("NVDA"),
            asset_class: DvpAssetClass::Equity,
            compliance_mode: DvpComplianceMode::StellarAuthRequired,
            cusip: cusip(&env, b"67066G104"),
            compliance_registry: None,
            unit_wad: WAD,
            active: true,
        },
    );

    // TTL extended on persistent asset config
    let ttl = env.as_contract(&router_id, || {
        env.storage()
            .persistent()
            .get_ttl(&Key::Asset(nvda_id.clone()))
    });
    assert!(ttl >= PERSISTENT_TTL_THRESHOLD);

    // Buy 2.0 NVDA (2e18 shares) for $280 USDC (max $150/share)
    let r = router.execute_dvp_buy(
        &buyer,
        &maker,
        &nvda_id,
        &(280 * STROOP),
        &(2 * STROOP),
        &(2 * WAD),
        &(150 * STROOP),
        &(T0 + 300),
    );
    assert_eq!(r.dvp_id, 1);
    assert_eq!(r.shares_wad, 2 * WAD);
    assert_eq!(r.cusip, cusip(&env, b"67066G104"));

    // Exact auths: both buyer and maker authorized
    let auth_addrs: soroban_sdk::Vec<Address> =
        soroban_sdk::Vec::from_iter(&env, env.auths().iter().map(|(a, _)| a.clone()));
    assert!(auth_addrs.contains(&buyer));
    assert!(auth_addrs.contains(&maker));

    // Exact DvpSettled event emitted and XDR-verified
    assert_eq!(
        env.events().all().filter_by_contract(&router_id),
        [DvpSettled {
            dvp_id: 1,
            buyer: buyer.clone(),
            maker: maker.clone(),
            asset: nvda_id.clone(),
            asset_class: DvpAssetClass::Equity,
            cusip: cusip(&env, b"67066G104"),
            usdc_amount: 280 * STROOP,
            asset_amount: 2 * STROOP,
            shares_wad: 2 * WAD,
            unit_wad: WAD,
        }
        .to_xdr(&env, &router_id)]
    );

    // Zero contract custody invariant
    let usdc = TokenClient::new(&env, &usdc_id);
    let nvda = TokenClient::new(&env, &nvda_id);
    assert_eq!(usdc.balance(&router_id), 0);
    assert_eq!(nvda.balance(&router_id), 0);
    assert_eq!(usdc.balance(&buyer), 220 * STROOP);
    assert_eq!(usdc.balance(&maker), 280 * STROOP);
    assert_eq!(nvda.balance(&buyer), 2 * STROOP);
    assert_eq!(nvda.balance(&maker), 8 * STROOP);

    // ShareFloor refusal
    assert_eq!(
        router.try_execute_dvp_buy(
            &buyer,
            &maker,
            &nvda_id,
            &(100 * STROOP),
            &STROOP,
            &(2 * WAD),
            &(150 * STROOP),
            &(T0 + 300),
        ),
        Err(Ok(DvpError::ShareFloorNotMet))
    );

    // Max price per share refusal ($160/share > $150/share ceiling)
    assert_eq!(
        router.try_execute_dvp_buy(
            &buyer,
            &maker,
            &nvda_id,
            &(160 * STROOP),
            &STROOP,
            &WAD,
            &(150 * STROOP),
            &(T0 + 300),
        ),
        Err(Ok(DvpError::PriceAboveLimit))
    );

    // Expired deadline refusal
    assert_eq!(
        router.try_execute_dvp_buy(
            &buyer,
            &maker,
            &nvda_id,
            &(100 * STROOP),
            &STROOP,
            &WAD,
            &(150 * STROOP),
            &(T0 - 1),
        ),
        Err(Ok(DvpError::DeadlineExpired))
    );
}

#[test]
fn erc3643_compliance_registry_blocks_unverified_wallets_and_enables_treasury_equity_collateral_swap(
) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = T0);

    let admin = Address::generate(&env);
    let party_a = Address::generate(&env);
    let party_b = Address::generate(&env);

    let usdc_id = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let tbill_id = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let spy_id = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();

    let comp_id = env.register(MockComplianceRegistry, ());
    let comp = MockComplianceRegistryClient::new(&env, &comp_id);
    let router_id = env.register(ParallaxDvpRouter, (&admin, &usdc_id));
    let router = ParallaxDvpRouterClient::new(&env, &router_id);

    StellarAssetClient::new(&env, &tbill_id).mint(&party_a, &(1_000 * STROOP));
    StellarAssetClient::new(&env, &spy_id).mint(&party_b, &(5 * STROOP));

    router.register_asset(
        &tbill_id,
        &DvpAssetConfig {
            ticker: symbol_short!("UST3M"),
            asset_class: DvpAssetClass::Treasury,
            compliance_mode: DvpComplianceMode::SorobanErc3643,
            cusip: cusip(&env, b"912797000"),
            compliance_registry: Some(comp_id.clone()),
            unit_wad: WAD,
            active: true,
        },
    );
    router.register_asset(
        &spy_id,
        &DvpAssetConfig {
            ticker: symbol_short!("SPY"),
            asset_class: DvpAssetClass::Etf,
            compliance_mode: DvpComplianceMode::SorobanErc3643,
            cusip: cusip(&env, b"78462F103"),
            compliance_registry: Some(comp_id.clone()),
            unit_wad: WAD,
            active: true,
        },
    );

    // Unverified party_a is refused fail-closed before any token movement
    comp.set_verified(&party_b, &true);
    assert!(!router.check_eligible(&tbill_id, &party_a));
    assert_eq!(
        router.try_execute_dvp_swap(
            &party_a,
            &party_b,
            &tbill_id,
            &(600 * STROOP),
            &spy_id,
            &STROOP,
            &(T0 + 300),
        ),
        Err(Ok(DvpError::NotEligible))
    );

    // Once both wallets are verified, 24/7 DTC T-Bill <-> SPY swap settles atomically with 0 custody
    comp.set_verified(&party_a, &true);
    assert!(router.check_eligible(&tbill_id, &party_a));
    let receipt = router.execute_dvp_swap(
        &party_a,
        &party_b,
        &tbill_id,
        &(600 * STROOP),
        &spy_id,
        &STROOP,
        &(T0 + 300),
    );
    assert_eq!(receipt.dvp_id, 1);
    assert_eq!(
        TokenClient::new(&env, &tbill_id).balance(&party_b),
        600 * STROOP
    );
    assert_eq!(TokenClient::new(&env, &spy_id).balance(&party_a), STROOP);
    assert_eq!(TokenClient::new(&env, &tbill_id).balance(&router_id), 0);
    assert_eq!(TokenClient::new(&env, &spy_id).balance(&router_id), 0);
}

#[test]
fn pause_and_two_step_admin_handover_work_cleanly() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = T0);

    let admin = Address::generate(&env);
    let next_admin = Address::generate(&env);
    let usdc_id = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let router_id = env.register(ParallaxDvpRouter, (&admin, &usdc_id));
    let router = ParallaxDvpRouterClient::new(&env, &router_id);

    router.set_paused(&true);
    assert!(router.is_paused());

    router.propose_admin(&next_admin);
    assert_eq!(router.pending_admin(), Some(next_admin.clone()));
    assert_eq!(router.admin(), admin);

    let accepted = router.accept_admin();
    assert_eq!(accepted, next_admin);
    assert_eq!(router.admin(), next_admin);
    assert_eq!(router.pending_admin(), None);
}
