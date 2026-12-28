#![cfg(test)]

use super::*;
use parallax_mock_cctp::{MockCctpMessenger, MockCctpMessengerClient};
use parallax_router::{ParallaxRouter, ParallaxRouterClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, Symbol,
};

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

    // Must reject reversed token order pool [USDC, XLM]
    let bad_cfg = entry.try_set_xlm_swap_pool(&xlm_id, &bad_pool_id);
    assert_eq!(bad_cfg, Err(Ok(CctpEntryError::SwapPoolInvalid)));

    // Configure valid [XLM, USDC] pool
    entry.set_xlm_swap_pool(&xlm_id, &pool_id);
    assert_eq!(entry.xlm_swap_config(), Some((xlm_id.clone(), pool_id.clone())));

    // 4. Test 1-sig USDC v2 (`buy_stock_cross_chain_v2`) with on-chain delivery_recipient
    usdc_admin.mint(&user_with_trustline, &50_0000000i128);
    let id_v2 = entry.buy_stock_cross_chain_v2(&CrossChainStockRequestV2 {
        user: user_with_trustline.clone(),
        amount: 20_0000007i128, // sub-10-stroop to verify canonicalization
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: evm_recipient(&env, 0x22),
        ticker: Symbol::new(&env, "NVDA"),
        min_shares_wad: 100_000_000_000_000_000i128,
        max_fee: 800_000i128,
        min_finality_threshold: 1000,
        approval_expiration_ledger: 2020,
        max_wrapper_fee: 5_000_000i128,
        deadline: 1_700_003_600,
    });
    assert_ne!(id_v2, BytesN::from_array(&env, &[0u8; 32]));
    assert_eq!(env.auths().len(), 1);
    assert_eq!(env.auths()[0].0, user_with_trustline);
    assert_eq!(messenger.nonce(), 1);

    // 5. Test 1-sig XLM Approach 1 (`use_contract_swap = false`: user-direct zero-custody swap)
    let est_100 = pool.estimate_swap(&0u32, &1u32, &100_0000000u128);
    assert!(est_100 > 110_000000); // ~$11.82 USDC
    let usdc_user_before = usdc.balance(&user_with_trustline);
    let accrued_before_a1 = entry.accrued_fees();

    let id_xlm_a1 = entry.buy_stock_cross_chain_with_xlm(&CrossChainXlmStockRequest {
        user: user_with_trustline.clone(),
        xlm_amount: 100_0000000i128,
        min_usdc_out: (est_100 as i128) * 98 / 100,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: evm_recipient(&env, 0x33),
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
    assert_eq!(env.auths().len(), 1);
    assert_eq!(env.auths()[0].0, user_with_trustline);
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

    let id_xlm_a2 = entry.buy_stock_cross_chain_with_xlm(&CrossChainXlmStockRequest {
        user: user_no_trustline.clone(),
        xlm_amount: 200_0000000i128,
        min_usdc_out: (est_200 as i128) * 98 / 100,
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: settler.clone(),
        delivery_recipient: evm_recipient(&env, 0x44),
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
    assert_eq!(env.auths().len(), 1);
    assert_eq!(env.auths()[0].0, user_no_trustline);
    assert_eq!(messenger.nonce(), 3);
    assert_eq!(xlm.balance(&entry_id), 0); // ZERO XLM left in contract!
    assert_eq!(xlm.balance(&user_no_trustline), 50_0000000i128);
    assert_eq!(usdc.balance(&user_no_trustline), 0); // User NEVER needed USDC!
    // Contract retained ONLY wrapper_take (0 here) + 0..=9 stroops canonical dust (NEVER forward_fee or principal!)
    let delta_a2 = usdc.balance(&entry_id) - entry_usdc_before_a2;
    assert!(delta_a2 >= 0 && delta_a2 < 10);
    assert_eq!(usdc.balance(&entry_id), entry.accrued_fees());

    // 7. Test Solana 32-byte delivery_recipient via Approach 2 (0-trustline XLM -> Solana)
    let id_sol_a2 = entry.buy_stock_cross_chain_with_xlm(&CrossChainXlmStockRequest {
        user: user_no_trustline.clone(),
        xlm_amount: 50_0000000i128,
        min_usdc_out: 40_000000i128,
        destination_domain: DOMAIN_SOLANA,
        route_mode: CrossChainRouteMode::DirectSolana,
        mint_recipient: solana_recipient(&env),
        delivery_recipient: solana_recipient(&env),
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
    assert_eq!(messenger.nonce(), 4);
    assert_eq!(xlm.balance(&entry_id), 0);
    assert_eq!(usdc.balance(&entry_id), entry.accrued_fees());

    // 8. Adversarial checks: bad EVM delivery_recipient & zero delivery_recipient rejected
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
        mint_recipient: settler,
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

    // 9. Fee withdrawal drains accrued fees to exactly 0
    let total_fees = entry.accrued_fees();
    if total_fees > 0 {
        entry.withdraw_fees(&total_fees);
    }
    assert_eq!(entry.accrued_fees(), 0);
    assert_eq!(usdc.balance(&entry_id), 0);
}
