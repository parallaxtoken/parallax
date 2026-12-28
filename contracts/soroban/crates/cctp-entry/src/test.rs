#![cfg(test)]

use super::*;
use parallax_mock_cctp::{MockCctpMessenger, MockCctpMessengerClient};
use parallax_router::{ParallaxRouter, ParallaxRouterClient};
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, Events as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    xdr::{ContractEventBody, ScVal},
    Address, BytesN, Env, Symbol,
};

fn assert_has_v2_event_with_delivery_recipient(
    env: &Env,
    entry_id: &Address,
    expected_delivery: &BytesN<32>,
) {
    let all_events = env.events().all();
    let contract_events = all_events.filter_by_contract(entry_id);
    let expected_bytes = expected_delivery.to_array();
    let found = contract_events.events().iter().any(|ev| {
        let ContractEventBody::V0(v0) = &ev.body;
        let has_v2_topic = v0.topics.first().is_some_and(|t| {
            matches!(t, ScVal::Symbol(s) if s.as_slice() == b"cross_chain_stock_initiated_v2")
        });
        if !has_v2_topic {
            return false;
        }
        if let ScVal::Map(Some(entries)) = &v0.data {
            entries.iter().any(|entry| {
                matches!(&entry.key, ScVal::Symbol(k) if k.as_slice() == b"delivery_recipient")
                    && matches!(&entry.val, ScVal::Bytes(b) if b.as_slice() == expected_bytes.as_slice())
            })
        } else {
            false
        }
    });
    assert!(
        found,
        "CrossChainStockInitiatedV2 event with expected delivery_recipient not found"
    );
}

fn evm_recipient(env: &Env, tail_byte: u8) -> BytesN<32> {
    let mut b = [0u8; 32];
    b[12] = 0xAB;
    b[31] = tail_byte;
    BytesN::from_array(env, &b)
}

fn solana_recipient(env: &Env) -> BytesN<32> {
    let mut b = [0x42u8; 32];
    b[0] = 0x77;
    BytesN::from_array(env, &b)
}

#[test]
fn test_xlm_to_usdc_and_cctp_cross_chain_stock_buy_zero_custody() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| {
        l.timestamp = 1_700_000_000;
        l.sequence_number = 1000;
    });

    let admin = Address::generate(&env);
    let fee_recipient = Address::generate(&env);
    let user = Address::generate(&env);

    // 1. Deploy pUSDC SAC + XLM SAC
    let usdc_sac = env.register_stellar_asset_contract_v2(admin.clone());
    let usdc_id = usdc_sac.address();
    let usdc_admin = StellarAssetClient::new(&env, &usdc_id);
    let usdc = TokenClient::new(&env, &usdc_id);

    let xlm_sac = env.register_stellar_asset_contract_v2(admin.clone());
    let xlm_id = xlm_sac.address();
    let xlm_admin = StellarAssetClient::new(&env, &xlm_id);

    // 2. Deploy Router for XLM -> pUSDC pre-swap ($0.25/XLM -> 2_500_000 stroops)
    let router_id = env.register(ParallaxRouter, (&admin, &usdc_id));
    let router = ParallaxRouterClient::new(&env, &router_id);
    router.set_rate(&xlm_id, &2_500_000i128);
    usdc_admin.mint(&router_id, &100_000_0000000i128);

    // 3. Deploy MockCctpMessenger (exact Circle ABI) + ParallaxCctpEntry
    let messenger_id = env.register(MockCctpMessenger, (DOMAIN_STELLAR,));
    let messenger = MockCctpMessengerClient::new(&env, &messenger_id);

    let entry_id = env.register(
        ParallaxCctpEntry,
        (
            &admin,
            &usdc_id,
            &messenger_id,
            &fee_recipient,
            25u32,         // 0.25% fee
            3_000_000i128, // 0.30 USDC min_fee
            10_000_000i128,
            1_000_000_0000000i128,
        ),
    );
    let entry = ParallaxCctpEntryClient::new(&env, &entry_id);

    // Configure Base (domain 6, EVM) and Solana (domain 5, non-EVM)
    entry.set_domain(&DOMAIN_BASE, &true, &true, &5_000_000i128, &true);
    entry.set_domain(&DOMAIN_SOLANA, &false, &true, &5_000_000i128, &true);

    // 4. User starts with 1,000 XLM and swaps XLM -> 250 pUSDC
    xlm_admin.mint(&user, &1_000_0000000i128);
    let usdc_out = router.swap_asset_to_usdc(&user, &xlm_id, &1_000_0000000i128, &240_0000000i128);
    assert_eq!(usdc_out, 250_0000000i128);
    assert_eq!(usdc.balance(&user), 250_0000000i128);

    // 5. Quote with sub-10-stroop amount (100.0000007 USDC) -> verify 10-stroop normalization!
    let spend = 100_0000007i128;
    let forward_fee = 500_000i128; // $0.05 Circle Base forward fee
    let q = entry.quote(&spend, &DOMAIN_BASE, &forward_fee);
    assert_eq!(q.net_burned % 10, 0);
    assert_eq!(q.fee + q.net_burned + q.remainder, spend);
    assert!(q.remainder > 0 && q.remainder < 10);
    assert_eq!(q.wrapper_take, q.fee - forward_fee);

    // 6. Execute cross-chain stock buy (NVDA on Base, min 0.65 real shares)
    let transfer_id = entry.buy_stock_cross_chain(&CrossChainStockRequest {
        user: user.clone(),
        amount: spend,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: evm_recipient(&env, 0x01),
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 650_000_000_000_000_000i128,
        max_fee: forward_fee,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 1020,
        max_wrapper_fee: q.fee,
        deadline: 1_700_003_600,
    });
    assert_ne!(transfer_id, BytesN::from_array(&env, &[0u8; 32]));
    assert_eq!(messenger.nonce(), 1);
    assert_eq!(entry.seq(), 1);

    // Zero principal custody check: entry holds ONLY wrapper_take, user kept exact remainder
    assert_eq!(usdc.balance(&entry_id), q.wrapper_take);
    assert_eq!(entry.accrued_fees(), q.wrapper_take);
    assert_eq!(
        usdc.balance(&user),
        250_0000000i128 - q.wrapper_take - q.net_burned
    );

    // 7. Execute Solana xStocks buy (32-byte recipient, TSLA)
    let sol_id = entry.buy_stock_cross_chain(&CrossChainStockRequest {
        user: user.clone(),
        amount: 50_0000000i128,
        destination_domain: DOMAIN_SOLANA,
        route_mode: CrossChainRouteMode::DirectSolana,
        mint_recipient: solana_recipient(&env),
        ticker: Symbol::new(&env, "TSLA"),
        min_shares_wad: 190_000_000_000_000_000i128,
        max_fee: 1_500_000i128,
        min_finality_threshold: 2000,
        approval_expiration_ledger: 1020,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
    });
    assert_ne!(sol_id, transfer_id);
    assert_eq!(messenger.nonce(), 2);

    // 8. Admin withdraws accrued fees cleanly
    let total_accrued = entry.accrued_fees();
    entry.withdraw_fees(&total_accrued);
    assert_eq!(usdc.balance(&entry_id), 0);
    assert_eq!(usdc.balance(&fee_recipient), total_accrued);
}

#[test]
fn test_rejects_bad_evm_recipient_shape_and_zero_min_shares() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| {
        l.timestamp = 1_700_000_000;
        l.sequence_number = 500;
    });

    let admin = Address::generate(&env);
    let user = Address::generate(&env);
    let usdc_id = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let messenger_id = env.register(MockCctpMessenger, (DOMAIN_STELLAR,));
    let entry_id = env.register(
        ParallaxCctpEntry,
        (
            &admin,
            &usdc_id,
            &messenger_id,
            &admin,
            25u32,
            3_000_000i128,
            10_000_000i128,
            1_000_000_0000000i128,
        ),
    );
    let entry = ParallaxCctpEntryClient::new(&env, &entry_id);
    entry.set_domain(&DOMAIN_BASE, &true, &true, &5_000_000i128, &true);

    // Non-zero leading 12 bytes rejected for EVM domain
    let bad_evm = solana_recipient(&env);
    let res = entry.try_buy_stock_cross_chain(&CrossChainStockRequest {
        user: user.clone(),
        amount: 20_0000000i128,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: bad_evm,
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 100_000_000_000_000_000i128,
        max_fee: 500_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 520,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
    });
    assert!(res.is_err());

    // Zero min_shares_wad rejected (Parallax invariant T2)
    let res2 = entry.try_buy_stock_cross_chain(&CrossChainStockRequest {
        user,
        amount: 20_0000000i128,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: evm_recipient(&env, 0x09),
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 0,
        max_fee: 500_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 520,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
    });
    assert!(res2.is_err());
}

#[test]
fn test_exact_auth_tree_for_admin_and_user_cctp_burn() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| {
        l.timestamp = 1_700_000_000;
        l.sequence_number = 700;
    });

    let admin = Address::generate(&env);
    let fee_recipient = Address::generate(&env);
    let user = Address::generate(&env);

    let usdc_sac = env.register_stellar_asset_contract_v2(admin.clone());
    let usdc_id = usdc_sac.address();
    let usdc_admin = token::StellarAssetClient::new(&env, &usdc_id);
    usdc_admin.mint(&user, &200_0000000i128);

    let messenger_id = env.register(MockCctpMessenger, (DOMAIN_STELLAR,));
    let entry_id = env.register(
        ParallaxCctpEntry,
        (
            &admin,
            &usdc_id,
            &messenger_id,
            &fee_recipient,
            10u32,
            100_000i128,
            10_000_000i128,
            1_000_000_0000000i128,
        ),
    );
    let entry = ParallaxCctpEntryClient::new(&env, &entry_id);

    // 1. set_domain must strictly require admin authorization
    entry.set_domain(&DOMAIN_BASE, &true, &true, &5_000_000i128, &true);
    let domain_auths = env.auths();
    assert_eq!(domain_auths.len(), 1);
    assert_eq!(domain_auths[0].0, admin);

    // 2. buy_stock_cross_chain must enforce outer-layer user.require_auth()
    entry.buy_stock_cross_chain(&CrossChainStockRequest {
        user: user.clone(),
        amount: 100_0000000i128,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: evm_recipient(&env, 0x42),
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 700_000_000_000_000_000i128,
        max_fee: 500_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 730,
        max_wrapper_fee: 1_500_000i128,
        deadline: 1_700_003_600,
    });
    let burn_auths = env.auths();
    assert_eq!(burn_auths.len(), 1);
    assert_eq!(burn_auths[0].0, user);

    // 3. Emergency pause circuit breaker strictly requires admin & halts burns atomically
    entry.set_paused(&true);
    let pause_auths = env.auths();
    assert_eq!(pause_auths.len(), 1);
    assert_eq!(pause_auths[0].0, admin);

    let paused_res = entry.try_buy_stock_cross_chain(&CrossChainStockRequest {
        user: user.clone(),
        amount: 50_0000000i128,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: evm_recipient(&env, 0x42),
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 300_000_000_000_000_000i128,
        max_fee: 500_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 730,
        max_wrapper_fee: 1_500_000i128,
        deadline: 1_700_003_600,
    });
    assert!(paused_res.is_err());

    // 4. withdraw_fees requires strictly admin authorization
    entry.set_paused(&false);
    let accrued = entry.accrued_fees();
    assert!(accrued > 0);
    entry.withdraw_fees(&accrued);
    let withdraw_auths = env.auths();
    assert_eq!(withdraw_auths.len(), 1);
    assert_eq!(withdraw_auths[0].0, admin);
}


#[test]
fn test_one_sig_v2_usdc_and_xlm_both_approaches_zero_custody() {
    use parallax_mock_aquarius_pool::{MockAquariusPool, MockAquariusPoolClient};

    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| {
        l.timestamp = 1_700_000_000;
        l.sequence_number = 2000;
    });

    let admin = Address::generate(&env);
    let fee_recipient = Address::generate(&env);
    let settler = evm_recipient(&env, 0xFE);
    let user_with_trustline = Address::generate(&env);
    let user_no_trustline = Address::generate(&env);

    // 1. Deploy XLM SAC + Circle USDC SAC
    let xlm_id = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let usdc_id = env.register_stellar_asset_contract_v2(admin.clone()).address();
    let xlm_admin = StellarAssetClient::new(&env, &xlm_id);
    let usdc_admin = StellarAssetClient::new(&env, &usdc_id);
    let xlm = TokenClient::new(&env, &xlm_id);
    let usdc = TokenClient::new(&env, &usdc_id);

    // 2. Deploy MockAquariusPool matching live Mainnet Aquarius CP ABI (~1.65M TVL ratio: 100 XLM ~= 11.83 USDC)
    let pool_id = env.register(MockAquariusPool, (&xlm_id, &usdc_id));
    let pool = MockAquariusPoolClient::new(&env, &pool_id);
    xlm_admin.mint(&pool_id, &10_000_000_0000000i128); // 10,000,000 XLM
    usdc_admin.mint(&pool_id, &1_183_000_0000000i128); // 1,183,000 USDC

    // Also deploy a reversed pool [USDC, XLM] to verify fail-closed token-order rejection
    let bad_pool_id = env.register(MockAquariusPool, (&usdc_id, &xlm_id));

    // 3. Deploy MockCctpMessenger + ParallaxCctpEntry
    let messenger_id = env.register(MockCctpMessenger, (DOMAIN_STELLAR,));
    let messenger = MockCctpMessengerClient::new(&env, &messenger_id);

    let entry_id = env.register(
        ParallaxCctpEntry,
        (
            &admin,
            &usdc_id,
            &messenger_id,
            &fee_recipient,
            10u32,          // 0.10% fee (matches live Mainnet params)
            100_000i128,    // $0.01 min_fee
            10_000_000i128, // $1.00 min_transfer
            1_000_000_0000000i128,
        ),
    );
    let entry = ParallaxCctpEntryClient::new(&env, &entry_id);
    entry.set_domain(&DOMAIN_BASE, &true, &true, &5_000_000i128, &true);
    entry.set_domain(&DOMAIN_SOLANA, &false, &true, &5_000_000i128, &true);

    // Must reject XLM buys before pool is configured
    xlm_admin.mint(&user_with_trustline, &500_0000000i128);
    let unconfigured = entry.try_buy_stock_cross_chain_with_xlm(&CrossChainXlmStockRequest {
        user: user_with_trustline.clone(),
        xlm_amount: 100_0000000i128,
        min_usdc_out: 10_0000000i128,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: evm_recipient(&env, 0x11),
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 50_000_000_000_000_000i128,
        max_fee: 800_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
        use_contract_swap: false,
    });
    assert_eq!(unconfigured, Err(Ok(CctpEntryError::XlmSwapNotConfigured)));

    // Must reject reversed token order pool [USDC, XLM] and same-token xlm_token == usdc_id
    let bad_cfg = entry.try_set_xlm_swap_pool(&xlm_id, &bad_pool_id);
    assert_eq!(bad_cfg, Err(Ok(CctpEntryError::SwapPoolInvalid)));
    let same_tok_cfg = entry.try_set_xlm_swap_pool(&usdc_id, &pool_id);
    assert_eq!(same_tok_cfg, Err(Ok(CctpEntryError::SwapPoolInvalid)));

    // Configure valid [XLM, USDC] pool and verify exact admin auth
    entry.set_xlm_swap_pool(&xlm_id, &pool_id);
    let set_pool_auths = env.auths();
    assert_eq!(set_pool_auths.len(), 1);
    assert_eq!(set_pool_auths[0].0, admin);
    assert!(matches!(
        &set_pool_auths[0].1.function,
        AuthorizedFunction::Contract((addr, fn_sym, _))
            if addr == &entry_id && fn_sym == &Symbol::new(&env, "set_xlm_swap_pool")
    ));
    assert!(set_pool_auths[0].1.sub_invocations.is_empty());
    assert_eq!(entry.xlm_swap_config(), Some((xlm_id.clone(), pool_id.clone())));

    // 4. Test 1-sig USDC v2 (`buy_stock_cross_chain_v2`) with on-chain delivery_recipient
    let v2_deliv_small = evm_recipient(&env, 0x22);
    usdc_admin.mint(&user_with_trustline, &50_0000000i128);
    let id_v2 = entry.buy_stock_cross_chain_v2(&CrossChainStockRequestV2 {
        user: user_with_trustline.clone(),
        amount: 20_0000007i128, // sub-10-stroop to verify canonicalization
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: v2_deliv_small.clone(),
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 100_000_000_000_000_000i128,
        max_fee: 800_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
    });
    assert_ne!(id_v2, BytesN::from_array(&env, &[0u8; 32]));
    let v2_auths = env.auths();
    assert_eq!(v2_auths.len(), 1);
    assert_eq!(v2_auths[0].0, user_with_trustline);
    assert!(matches!(
        &v2_auths[0].1.function,
        AuthorizedFunction::Contract((addr, fn_sym, _))
            if addr == &entry_id && fn_sym == &Symbol::new(&env, "buy_stock_cross_chain_v2")
    ));
    assert_eq!(v2_auths[0].1.sub_invocations.len(), 2); // usdc.approve + deposit_for_burn_with_hook (wrapper_take == 0)
    assert_has_v2_event_with_delivery_recipient(&env, &entry_id, &v2_deliv_small);
    assert_eq!(messenger.nonce(), 1);

    // 5. Test 1-sig XLM Approach 1 (`use_contract_swap = false`: user-direct zero-custody swap)
    let est_100 = pool.estimate_swap(&0u32, &1u32, &100_0000000u128);
    assert!(est_100 > 110_000000); // ~$11.82 USDC
    let usdc_user_before = usdc.balance(&user_with_trustline);
    let accrued_before_a1 = entry.accrued_fees();

    let a1_deliv_small = evm_recipient(&env, 0x33);
    let id_xlm_a1 = entry.buy_stock_cross_chain_with_xlm(&CrossChainXlmStockRequest {
        user: user_with_trustline.clone(),
        xlm_amount: 100_0000000i128,
        min_usdc_out: (est_100 as i128) * 98 / 100,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: a1_deliv_small.clone(),
        ticker: Symbol::new(&env, "AAPL"),
        min_shares_wad: 40_000_000_000_000_000i128,
        max_fee: 800_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
        use_contract_swap: false,
    });
    assert_ne!(id_xlm_a1, id_v2);
    let a1_auths = env.auths();
    assert_eq!(a1_auths.len(), 1);
    assert_eq!(a1_auths[0].0, user_with_trustline);
    assert!(matches!(
        &a1_auths[0].1.function,
        AuthorizedFunction::Contract((addr, fn_sym, _))
            if addr == &entry_id && fn_sym == &Symbol::new(&env, "buy_stock_cross_chain_with_xlm")
    ));
    assert_eq!(a1_auths[0].1.sub_invocations.len(), 3); // pool.swap + usdc.approve + deposit_for_burn_with_hook
    assert_has_v2_event_with_delivery_recipient(&env, &entry_id, &a1_deliv_small);
    assert_eq!(messenger.nonce(), 2);
    assert_eq!(xlm.balance(&entry_id), 0); // ZERO XLM ever in contract
    assert_eq!(usdc.balance(&entry_id), entry.accrued_fees());
    // User retained at most 9 rounding stroops from the swap (ZERO forward_fee stranded!)
    assert!(usdc.balance(&user_with_trustline) - usdc_user_before < 10);
    assert_eq!(entry.accrued_fees(), accrued_before_a1); // since base_fee <= forward_fee, wrapper_take == 0

    // 6. Test 1-sig XLM Approach 2 (`use_contract_swap = true`: contract-intermediated atomic swap for 0-trustline users)
    xlm_admin.mint(&user_no_trustline, &250_0000000i128);
    assert_eq!(usdc.balance(&user_no_trustline), 0);
    let est_200 = pool.estimate_swap(&0u32, &1u32, &200_0000000u128);
    let entry_usdc_before_a2 = usdc.balance(&entry_id);

    let a2_deliv_small = evm_recipient(&env, 0x44);
    let id_xlm_a2 = entry.buy_stock_cross_chain_with_xlm(&CrossChainXlmStockRequest {
        user: user_no_trustline.clone(),
        xlm_amount: 200_0000000i128,
        min_usdc_out: (est_200 as i128) * 98 / 100,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: a2_deliv_small.clone(),
        ticker: Symbol::new(&env, "TSLA"),
        min_shares_wad: 50_000_000_000_000_000i128,
        max_fee: 800_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
        use_contract_swap: true,
    });
    assert_ne!(id_xlm_a2, id_xlm_a1);
    let a2_auths = env.auths();
    assert_eq!(a2_auths.len(), 1);
    assert_eq!(a2_auths[0].0, user_no_trustline);
    assert!(matches!(
        &a2_auths[0].1.function,
        AuthorizedFunction::Contract((addr, fn_sym, _))
            if addr == &entry_id && fn_sym == &Symbol::new(&env, "buy_stock_cross_chain_with_xlm")
    ));
    assert_eq!(a2_auths[0].1.sub_invocations.len(), 1); // xlm.transfer only
    assert_has_v2_event_with_delivery_recipient(&env, &entry_id, &a2_deliv_small);
    assert_eq!(messenger.nonce(), 3);
    assert_eq!(xlm.balance(&entry_id), 0); // ZERO XLM left in contract!
    assert_eq!(xlm.balance(&user_no_trustline), 50_0000000i128);
    assert_eq!(usdc.balance(&user_no_trustline), 0); // User NEVER needed USDC!
    // Contract retained ONLY wrapper_take (0 here) + 0..=9 stroops canonical dust (NEVER forward_fee or principal!)
    let delta_a2 = usdc.balance(&entry_id) - entry_usdc_before_a2;
    assert!(delta_a2 >= 0 && delta_a2 < 10);
    assert_eq!(usdc.balance(&entry_id), entry.accrued_fees());

    // 7. Test Solana 32-byte delivery_recipient via Approach 2 (0-trustline XLM -> Solana)
    let sol_deliv = solana_recipient(&env);
    let id_sol_a2 = entry.buy_stock_cross_chain_with_xlm(&CrossChainXlmStockRequest {
        user: user_no_trustline.clone(),
        xlm_amount: 50_0000000i128,
        min_usdc_out: 40_000000i128,
        destination_domain: DOMAIN_SOLANA,
        route_mode: CrossChainRouteMode::DirectSolana,
        mint_recipient: solana_recipient(&env),
        delivery_recipient: sol_deliv.clone(),
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 10_000_000_000_000_000i128,
        max_fee: 1_400_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
        use_contract_swap: true,
    });
    assert_ne!(id_sol_a2, id_xlm_a2);
    assert_has_v2_event_with_delivery_recipient(&env, &entry_id, &sol_deliv);
    assert_eq!(messenger.nonce(), 4);
    assert_eq!(xlm.balance(&entry_id), 0);
    assert_eq!(usdc.balance(&entry_id), entry.accrued_fees());

    // 8. Test `wrapper_take > 0` across ALL THREE new paths ($1,500 USDC / 12,000 XLM where 10 bps > $0.40 forward_fee)
    let forward_fee_hi = 4_000_000i128; // $0.40 forward_fee (<= $0.50 domain max_forward_fee); 10 bps of $1,500 = $1.50 -> wrapper_take = $1.10

    // 8a. `buy_stock_cross_chain_v2` with wrapper_take > 0
    usdc_admin.mint(&user_with_trustline, &1_500_0000000i128);
    let q_v2_hi = entry.quote(&1_500_0000000i128, &DOMAIN_BASE, &forward_fee_hi);
    assert!(q_v2_hi.wrapper_take > 0);
    let accrued_before_8a = entry.accrued_fees();
    let v2_deliv_hi = evm_recipient(&env, 0x55);
    entry.buy_stock_cross_chain_v2(&CrossChainStockRequestV2 {
        user: user_with_trustline.clone(),
        amount: 1_500_0000000i128,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: v2_deliv_hi.clone(),
        ticker: Symbol::new(&env, "MSFT"),
        min_shares_wad: 3_000_000_000_000_000_000i128,
        max_fee: forward_fee_hi,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: q_v2_hi.fee,
        deadline: 1_700_003_600,
    });
    let auths_8a = env.auths();
    assert_eq!(auths_8a.len(), 1);
    assert_eq!(auths_8a[0].0, user_with_trustline);
    assert_eq!(auths_8a[0].1.sub_invocations.len(), 3); // usdc.transfer(wrapper_take) + usdc.approve + deposit_for_burn_with_hook
    assert_has_v2_event_with_delivery_recipient(&env, &entry_id, &v2_deliv_hi);
    assert_eq!(entry.accrued_fees(), accrued_before_8a + q_v2_hi.wrapper_take);
    assert_eq!(usdc.balance(&entry_id), entry.accrued_fees());

    // 8b. `buy_stock_cross_chain_with_xlm` (`use_contract_swap = false`) with wrapper_take > 0
    xlm_admin.mint(&user_with_trustline, &12_000_0000000i128);
    let est_12k_a1 = pool.estimate_swap(&0u32, &1u32, &12_000_0000000u128) as i128;
    let q_12k_a1 = entry.quote(&est_12k_a1, &DOMAIN_BASE, &forward_fee_hi);
    assert!(q_12k_a1.wrapper_take > 0);
    let accrued_before_8b = entry.accrued_fees();
    let a1_deliv_hi = evm_recipient(&env, 0x66);
    entry.buy_stock_cross_chain_with_xlm(&CrossChainXlmStockRequest {
        user: user_with_trustline.clone(),
        xlm_amount: 12_000_0000000i128,
        min_usdc_out: est_12k_a1 * 98 / 100,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: a1_deliv_hi.clone(),
        ticker: Symbol::new(&env, "AAPL"),
        min_shares_wad: 5_000_000_000_000_000_000i128,
        max_fee: forward_fee_hi,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: q_12k_a1.fee,
        deadline: 1_700_003_600,
        use_contract_swap: false,
    });
    let auths_8b = env.auths();
    assert_eq!(auths_8b.len(), 1);
    assert_eq!(auths_8b[0].0, user_with_trustline);
    assert_eq!(auths_8b[0].1.sub_invocations.len(), 4); // pool.swap + usdc.transfer(wrapper_take) + usdc.approve + deposit_for_burn_with_hook
    assert_has_v2_event_with_delivery_recipient(&env, &entry_id, &a1_deliv_hi);
    assert_eq!(entry.accrued_fees(), accrued_before_8b + q_12k_a1.wrapper_take);
    assert_eq!(usdc.balance(&entry_id), entry.accrued_fees());
    assert_eq!(xlm.balance(&entry_id), 0);

    // 8c. `buy_stock_cross_chain_with_xlm` (`use_contract_swap = true`) with wrapper_take > 0
    xlm_admin.mint(&user_no_trustline, &12_000_0000000i128);
    let est_12k_a2 = pool.estimate_swap(&0u32, &1u32, &12_000_0000000u128) as i128;
    let q_12k_a2 = entry.quote(&est_12k_a2, &DOMAIN_BASE, &forward_fee_hi);
    assert!(q_12k_a2.wrapper_take > 0);
    let accrued_before_8c = entry.accrued_fees();
    let a2_deliv_hi = evm_recipient(&env, 0x77);
    entry.buy_stock_cross_chain_with_xlm(&CrossChainXlmStockRequest {
        user: user_no_trustline.clone(),
        xlm_amount: 12_000_0000000i128,
        min_usdc_out: est_12k_a2 * 98 / 100,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: a2_deliv_hi.clone(),
        ticker: Symbol::new(&env, "TSLA"),
        min_shares_wad: 5_000_000_000_000_000_000i128,
        max_fee: forward_fee_hi,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: q_12k_a2.fee,
        deadline: 1_700_003_600,
        use_contract_swap: true,
    });
    let auths_8c = env.auths();
    assert_eq!(auths_8c.len(), 1);
    assert_eq!(auths_8c[0].0, user_no_trustline);
    assert_eq!(auths_8c[0].1.sub_invocations.len(), 1); // xlm.transfer only
    assert_has_v2_event_with_delivery_recipient(&env, &entry_id, &a2_deliv_hi);
    let delta_8c = entry.accrued_fees() - accrued_before_8c;
    assert!(delta_8c >= q_12k_a2.wrapper_take && delta_8c < q_12k_a2.wrapper_take + 10);
    assert_eq!(usdc.balance(&entry_id), entry.accrued_fees());
    assert_eq!(xlm.balance(&entry_id), 0);

    // 9. Adversarial checks: bad EVM delivery_recipient, zero delivery_recipient, XlmAmountInvalid, and Paused
    let bad_deliv = entry.try_buy_stock_cross_chain_v2(&CrossChainStockRequestV2 {
        user: user_with_trustline.clone(),
        amount: 20_0000000i128,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: solana_recipient(&env), // non-zero leading 12 bytes on EVM domain!
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 100_000_000_000_000_000i128,
        max_fee: 800_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
    });
    assert_eq!(bad_deliv, Err(Ok(CctpEntryError::DeliveryRecipientShape)));

    let zero_deliv = entry.try_buy_stock_cross_chain_v2(&CrossChainStockRequestV2 {
        user: user_with_trustline.clone(),
        amount: 20_0000000i128,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: BytesN::from_array(&env, &[0u8; 32]),
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 100_000_000_000_000_000i128,
        max_fee: 800_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
    });
    assert_eq!(zero_deliv, Err(Ok(CctpEntryError::DeliveryRecipientZero)));

    for bad_xlm in [0i128, -1i128] {
        let bad_xlm_res = entry.try_buy_stock_cross_chain_with_xlm(&CrossChainXlmStockRequest {
            user: user_with_trustline.clone(),
            xlm_amount: bad_xlm,
            min_usdc_out: 10_0000000i128,
            destination_domain: DOMAIN_BASE,
            route_mode: CrossChainRouteMode::DirectBase,
            mint_recipient: settler.clone(),
            delivery_recipient: evm_recipient(&env, 0x88),
            ticker: Symbol::new(&env, "NVDA"),
            min_shares_wad: 50_000_000_000_000_000i128,
            max_fee: 800_000i128,
            min_finality_threshold: 1000,
            approval_expiration_ledger: 2020,
            max_wrapper_fee: 5_000_000i128,
            deadline: 1_700_003_600,
            use_contract_swap: false,
        });
        assert_eq!(bad_xlm_res, Err(Ok(CctpEntryError::XlmAmountInvalid)));
    }

    entry.set_paused(&true);
    let paused_v2 = entry.try_buy_stock_cross_chain_v2(&CrossChainStockRequestV2 {
        user: user_with_trustline.clone(),
        amount: 20_0000000i128,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: evm_recipient(&env, 0x99),
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 100_000_000_000_000_000i128,
        max_fee: 800_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
    });
    assert_eq!(paused_v2, Err(Ok(CctpEntryError::Paused)));

    let paused_xlm = entry.try_buy_stock_cross_chain_with_xlm(&CrossChainXlmStockRequest {
        user: user_with_trustline.clone(),
        xlm_amount: 100_0000000i128,
        min_usdc_out: 10_0000000i128,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler,
        delivery_recipient: evm_recipient(&env, 0x99),
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 50_000_000_000_000_000i128,
        max_fee: 800_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
        use_contract_swap: true,
    });
    assert_eq!(paused_xlm, Err(Ok(CctpEntryError::Paused)));
    entry.set_paused(&false);

    // 10. Fee withdrawal validation & unconditional full drain
    assert_eq!(entry.try_withdraw_fees(&0), Err(Ok(CctpEntryError::BadParams)));
    assert_eq!(entry.try_withdraw_fees(&-1), Err(Ok(CctpEntryError::BadParams)));

    let total_fees = entry.accrued_fees();
    assert!(total_fees > 0);
    assert_eq!(usdc.balance(&entry_id), total_fees);
    entry.withdraw_fees(&total_fees);
    assert_eq!(entry.accrued_fees(), 0);
    assert_eq!(usdc.balance(&entry_id), 0);
    assert_eq!(usdc.balance(&fee_recipient), total_fees);
}
