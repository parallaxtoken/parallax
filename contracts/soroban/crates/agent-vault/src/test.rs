#![cfg(test)]

use super::*;
use parallax_cctp_entry::{
    ParallaxCctpEntry, ParallaxCctpEntryClient, DOMAIN_BASE, DOMAIN_STELLAR,
};
use parallax_mock_cctp::{MockCctpMessenger, MockCctpMessengerClient};
use soroban_sdk::{
    map, symbol_short,
    testutils::{Address as _, AuthorizedFunction, Ledger, MockAuth, MockAuthInvoke},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, IntoVal, Symbol,
};

const T0: u64 = 1_800_000_000;
const USDC: i128 = 10_000_000; // 1 USDC in 7-decimal stroops
const NVDA_MAX_PRICE: i128 = 200 * USDC;
/// Circle's current forwarding fee, passed with each order (0.05 USDC).
const FWD: i128 = 500_000;

struct Setup<'a> {
    env: Env,
    vault_id: Address,
    vault: ParallaxAgentVaultClient<'a>,
    usdc: TokenClient<'a>,
    usdc_admin: StellarAssetClient<'a>,
    messenger: MockCctpMessengerClient<'a>,

    admin: Address,
}

fn evm(env: &Env, tail: u8) -> BytesN<32> {
    let mut b = [0u8; 32];
    b[12] = 0xAB;
    b[31] = tail;
    BytesN::from_array(env, &b)
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| {
        l.timestamp = T0;
        l.sequence_number = 1_000;
    });

    let admin = Address::generate(&env);
    let usdc_id = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let messenger_id = env.register(MockCctpMessenger, (DOMAIN_STELLAR,));
    let entry_id = env.register(
        ParallaxCctpEntry,
        (
            &admin,
            &usdc_id,
            &messenger_id,
            &Address::generate(&env),
            25u32,         // 0.25% fee
            3_000_000i128, // 0.30 USDC minimum fee
            USDC,          // 1 USDC minimum transfer
            1_000_000 * USDC,
        ),
    );
    ParallaxCctpEntryClient::new(&env, &entry_id).set_domain(
        &DOMAIN_BASE,
        &true,
        &true,
        &5_000_000i128,
        &true,
    );

    let vault_id = env.register(
        ParallaxAgentVault,
        (
            &admin,
            &usdc_id,
            &entry_id,
            &messenger_id,
            100 * USDC,
            500 * USDC,
        ),
    );

    Setup {
        vault: ParallaxAgentVaultClient::new(&env, &vault_id),
        usdc: TokenClient::new(&env, &usdc_id),
        usdc_admin: StellarAssetClient::new(&env, &usdc_id),
        messenger: MockCctpMessengerClient::new(&env, &messenger_id),
        vault_id,

        admin,
        env,
    }
}

fn route(env: &Env) -> RouteCfg {
    RouteCfg {
        destination_domain: DOMAIN_BASE,
        route_mode: CrossChainRouteMode::DirectBase,
        mint_recipient: evm(env, 0x01),
        delivery_recipient: evm(env, 0x02),
        max_forward_fee: 5_000_000, // 0.5 USDC ceiling
        min_finality_threshold: 1_000,
        max_fee_usdc: 5 * USDC,
    }
}

fn terms(env: &Env) -> MandateTerms {
    MandateTerms {
        max_order_usdc: 20 * USDC,
        daily_cap_usdc: 30 * USDC,
        max_orders_per_day: 3,
        approval_above_usdc: 15 * USDC,
        price_limits: map![env, (symbol_short!("NVDA"), NVDA_MAX_PRICE)],
        route: route(env),
        expires_at: T0 + 30 * 86_400,
    }
}

fn funded_owner(s: &Setup, amount: i128) -> Address {
    let owner = Address::generate(&s.env);
    s.usdc_admin.mint(&owner, &amount);
    s.vault.deposit(&owner, &amount);
    owner
}

/// Fees for a 10 USDC order: 0.30 USDC total, of which 0.25 goes to Parallax and 0.05 to Circle
/// inside the burn. Burned: 9.75 USDC; spent from the owner: all 10 USDC.
const TEN_NET_BURNED: i128 = 97_500_000;

#[test]
fn agent_buy_goes_through_the_live_purchase_contract_with_only_the_agents_signature() {
    let s = setup();
    let owner = funded_owner(&s, 100 * USDC);
    let agent = Address::generate(&s.env);
    s.vault.grant_mandate(&owner, &agent, &terms(&s.env));

    let nvda = symbol_short!("NVDA");
    let amount = 10 * USDC;
    // Only the agent signs. Every inner step must be authorized by the vault itself.
    s.env.mock_auths(&[MockAuth {
        address: &agent,
        invoke: &MockAuthInvoke {
            contract: &s.vault_id,
            fn_name: "execute_agent_buy",
            args: (&owner, &agent, &nvda, amount, 0i128, FWD).into_val(&s.env),
            sub_invokes: &[],
        },
    }]);
    let outcome = s
        .vault
        .execute_agent_buy(&owner, &agent, &nvda, &amount, &0i128, &FWD);
    let OrderOutcome::Executed(r) = outcome else {
        panic!("expected an executed order");
    };

    assert_eq!(r.spent_usdc, amount);
    assert_eq!(r.delivery_recipient, evm(&s.env, 0x02));
    assert_eq!(r.source, OrderSource::Agent(agent.clone()));
    // Price guard: at most 200 USDC per share.
    assert_eq!(r.min_shares_wad, TEN_NET_BURNED * WAD / NVDA_MAX_PRICE);
    assert_eq!(s.messenger.nonce(), 1);
    assert_eq!(s.vault.balance(&owner), 90 * USDC);
    // The vault holds exactly the owners' balances: nothing left behind.
    assert_eq!(s.usdc.balance(&s.vault_id), 90 * USDC);
    assert_eq!(s.usdc.allowance(&s.vault_id, &s.messenger.address), 0);
}

#[test]
fn owner_signs_deposits_mandates_and_withdrawals() {
    let s = setup();
    let owner = Address::generate(&s.env);
    let agent = Address::generate(&s.env);
    s.usdc_admin.mint(&owner, &(50 * USDC));

    s.vault.deposit(&owner, &(50 * USDC));
    assert_eq!(s.env.auths()[0].0, owner);
    s.vault.grant_mandate(&owner, &agent, &terms(&s.env));
    let (who, call) = &s.env.auths()[0];
    assert_eq!(who, &owner);
    let AuthorizedFunction::Contract((contract, name, _)) = &call.function else {
        panic!("expected a contract call");
    };
    assert_eq!(contract, &s.vault_id);
    assert_eq!(name, &Symbol::new(&s.env, "grant_mandate"));
    s.vault.withdraw(&owner, &(20 * USDC));
    assert_eq!(s.env.auths()[0].0, owner);
    assert_eq!(s.usdc.balance(&owner), 20 * USDC);
    assert_eq!(s.vault.balance(&owner), 30 * USDC);
    s.vault.revoke_mandate(&owner, &agent);
    assert_eq!(s.env.auths()[0].0, owner);
}

#[test]
fn mandate_rules_are_enforced() {
    let s = setup();
    let owner = funded_owner(&s, 200 * USDC);
    let agent = Address::generate(&s.env);
    let nvda = symbol_short!("NVDA");
    s.vault.grant_mandate(&owner, &agent, &terms(&s.env));

    // A stock not on the owner's list.
    assert_eq!(
        s.vault.try_execute_agent_buy(
            &owner,
            &agent,
            &symbol_short!("TSLA"),
            &(5 * USDC),
            &0,
            &FWD
        ),
        Err(Ok(VaultError::TickerNotAllowed))
    );
    // Above the largest single order.
    assert_eq!(
        s.vault
            .try_execute_agent_buy(&owner, &agent, &nvda, &(21 * USDC), &0, &FWD),
        Err(Ok(VaultError::OrderCapExceeded))
    );
    // An unknown agent.
    let stranger = Address::generate(&s.env);
    assert_eq!(
        s.vault
            .try_execute_agent_buy(&owner, &stranger, &nvda, &(5 * USDC), &0, &FWD),
        Err(Ok(VaultError::MandateNotFound))
    );

    // Two orders of 10 and 10, then 10 more would pass 30 only with a third order (allowed: 3).
    s.vault
        .execute_agent_buy(&owner, &agent, &nvda, &(10 * USDC), &0, &FWD);
    s.vault
        .execute_agent_buy(&owner, &agent, &nvda, &(10 * USDC), &0, &FWD);
    assert_eq!(
        s.vault
            .try_execute_agent_buy(&owner, &agent, &nvda, &(11 * USDC), &0, &FWD),
        Err(Ok(VaultError::DailyCapExceeded))
    );
    s.vault
        .execute_agent_buy(&owner, &agent, &nvda, &(5 * USDC), &0, &FWD);
    // Fourth order of the day.
    assert_eq!(
        s.vault
            .try_execute_agent_buy(&owner, &agent, &nvda, &(2 * USDC), &0, &FWD),
        Err(Ok(VaultError::OrderCountExceeded))
    );

    // Re-granting the same day does not reset today's spending.
    s.vault.grant_mandate(&owner, &agent, &terms(&s.env));
    assert_eq!(
        s.vault
            .try_execute_agent_buy(&owner, &agent, &nvda, &(2 * USDC), &0, &FWD),
        Err(Ok(VaultError::OrderCountExceeded))
    );

    // The next day starts fresh.
    s.env.ledger().with_mut(|l| l.timestamp = T0 + 86_400);
    s.vault
        .execute_agent_buy(&owner, &agent, &nvda, &(10 * USDC), &0, &FWD);

    // Off switch.
    s.vault.revoke_mandate(&owner, &agent);
    assert_eq!(
        s.vault
            .try_execute_agent_buy(&owner, &agent, &nvda, &(5 * USDC), &0, &FWD),
        Err(Ok(VaultError::MandateInactive))
    );
}

#[test]
fn mandate_expires() {
    let s = setup();
    let owner = funded_owner(&s, 50 * USDC);
    let agent = Address::generate(&s.env);
    s.vault.grant_mandate(&owner, &agent, &terms(&s.env));
    s.env
        .ledger()
        .with_mut(|l| l.timestamp = T0 + 30 * 86_400 + 1);
    assert_eq!(
        s.vault.try_execute_agent_buy(
            &owner,
            &agent,
            &symbol_short!("NVDA"),
            &(5 * USDC),
            &0,
            &FWD
        ),
        Err(Ok(VaultError::MandateInactive))
    );
}

#[test]
fn price_guard_uses_the_stricter_of_owner_and_agent() {
    let s = setup();
    let owner = funded_owner(&s, 50 * USDC);
    let agent = Address::generate(&s.env);
    s.vault.grant_mandate(&owner, &agent, &terms(&s.env));
    let floor = TEN_NET_BURNED * WAD / NVDA_MAX_PRICE;

    let OrderOutcome::Executed(low) = s.vault.execute_agent_buy(
        &owner,
        &agent,
        &symbol_short!("NVDA"),
        &(10 * USDC),
        &1,
        &FWD,
    ) else {
        panic!("expected an executed order");
    };
    assert_eq!(low.min_shares_wad, floor);

    let OrderOutcome::Executed(high) = s.vault.execute_agent_buy(
        &owner,
        &agent,
        &symbol_short!("NVDA"),
        &(10 * USDC),
        &(floor * 2),
        &FWD,
    ) else {
        panic!("expected an executed order");
    };
    assert_eq!(high.min_shares_wad, floor * 2);
}

#[test]
fn large_orders_wait_for_the_owner() {
    let s = setup();
    let owner = funded_owner(&s, 100 * USDC);
    let agent = Address::generate(&s.env);
    let nvda = symbol_short!("NVDA");
    s.vault.grant_mandate(&owner, &agent, &terms(&s.env));

    let OrderOutcome::Pending(id) =
        s.vault
            .execute_agent_buy(&owner, &agent, &nvda, &(18 * USDC), &0, &FWD)
    else {
        panic!("expected a pending order");
    };
    // Nothing spent yet.
    assert_eq!(s.vault.balance(&owner), 100 * USDC);
    assert_eq!(s.messenger.nonce(), 0);
    assert_eq!(s.vault.pending(&owner).len(), 1);

    let r = s.vault.approve_pending(&owner, &id, &FWD);
    assert_eq!(s.env.auths()[0].0, owner);
    assert_eq!(r.order_id, id);
    assert_eq!(s.vault.balance(&owner), 82 * USDC);
    assert_eq!(s.vault.pending(&owner).len(), 0);
    assert_eq!(
        s.vault.try_approve_pending(&owner, &id, &FWD),
        Err(Ok(VaultError::PendingNotFound))
    );

    // A rejected order never runs.
    let OrderOutcome::Pending(id2) =
        s.vault
            .execute_agent_buy(&owner, &agent, &nvda, &(16 * USDC), &0, &FWD)
    else {
        panic!("expected a pending order");
    };
    s.vault.reject_pending(&owner, &id2);
    assert_eq!(s.env.auths()[0].0, owner);
    assert_eq!(s.vault.pending(&owner).len(), 0);
    assert_eq!(s.vault.balance(&owner), 82 * USDC);

    // Approval still respects the daily cap (18 used; 16 more would pass 30).
    let OrderOutcome::Pending(id3) =
        s.vault
            .execute_agent_buy(&owner, &agent, &nvda, &(16 * USDC), &0, &FWD)
    else {
        panic!("expected a pending order");
    };
    assert_eq!(
        s.vault.try_approve_pending(&owner, &id3, &FWD),
        Err(Ok(VaultError::DailyCapExceeded))
    );
}

#[test]
fn pending_orders_expire_and_stop_with_a_revoked_agent() {
    let s = setup();
    let owner = funded_owner(&s, 100 * USDC);
    let agent = Address::generate(&s.env);
    let nvda = symbol_short!("NVDA");
    s.vault.grant_mandate(&owner, &agent, &terms(&s.env));

    let OrderOutcome::Pending(id) =
        s.vault
            .execute_agent_buy(&owner, &agent, &nvda, &(18 * USDC), &0, &FWD)
    else {
        panic!("expected a pending order");
    };
    s.env.ledger().with_mut(|l| l.timestamp = T0 + 86_400 + 1);
    assert_eq!(
        s.vault.try_approve_pending(&owner, &id, &FWD),
        Err(Ok(VaultError::PendingExpired))
    );

    let OrderOutcome::Pending(id2) =
        s.vault
            .execute_agent_buy(&owner, &agent, &nvda, &(18 * USDC), &0, &FWD)
    else {
        panic!("expected a pending order");
    };
    s.vault.revoke_mandate(&owner, &agent);
    assert_eq!(
        s.vault.try_approve_pending(&owner, &id2, &FWD),
        Err(Ok(VaultError::MandateInactive))
    );
    assert_eq!(s.vault.balance(&owner), 100 * USDC);
}

#[test]
fn owners_balances_are_separate() {
    let s = setup();
    let rich = funded_owner(&s, 100 * USDC);
    let poor = funded_owner(&s, 5 * USDC);
    let agent = Address::generate(&s.env);
    s.vault.grant_mandate(&poor, &agent, &terms(&s.env));
    assert_eq!(
        s.vault.try_execute_agent_buy(
            &poor,
            &agent,
            &symbol_short!("NVDA"),
            &(10 * USDC),
            &0,
            &FWD
        ),
        Err(Ok(VaultError::InsufficientBalance))
    );
    assert_eq!(
        s.vault.try_withdraw(&poor, &(6 * USDC)),
        Err(Ok(VaultError::InsufficientBalance))
    );
    assert_eq!(s.vault.balance(&rich), 100 * USDC);
    assert_eq!(s.usdc.balance(&s.vault_id), 105 * USDC);
}

#[test]
fn launch_limits_and_pause_bound_every_owner() {
    let s = setup();
    let owner = funded_owner(&s, 1_000 * USDC);
    let agent = Address::generate(&s.env);
    let nvda = symbol_short!("NVDA");
    let mut big = terms(&s.env);
    big.max_order_usdc = 500 * USDC;
    big.daily_cap_usdc = 1_000 * USDC;
    big.approval_above_usdc = 500 * USDC;
    big.max_orders_per_day = 20;
    s.vault.grant_mandate(&owner, &agent, &big);

    // Launch limit: 100 USDC per order, whatever the owner allows.
    assert_eq!(
        s.vault
            .try_execute_agent_buy(&owner, &agent, &nvda, &(101 * USDC), &0, &FWD),
        Err(Ok(VaultError::LaunchOrderLimit))
    );
    // Launch limit: 500 USDC per owner per day.
    for _ in 0..5 {
        s.vault
            .execute_agent_buy(&owner, &agent, &nvda, &(100 * USDC), &0, &FWD);
    }
    assert_eq!(s.vault.owner_spent_today(&owner), 500 * USDC);
    assert_eq!(
        s.vault
            .try_execute_agent_buy(&owner, &agent, &nvda, &USDC, &0, &FWD),
        Err(Ok(VaultError::LaunchDailyLimit))
    );

    // Pause stops orders; withdrawals still work.
    s.env.ledger().with_mut(|l| l.timestamp = T0 + 86_400);
    s.vault.set_paused(&true);
    assert_eq!(s.env.auths()[0].0, s.admin);
    assert_eq!(
        s.vault
            .try_execute_agent_buy(&owner, &agent, &nvda, &(5 * USDC), &0, &FWD),
        Err(Ok(VaultError::Paused))
    );
    s.vault.withdraw(&owner, &(500 * USDC));
    assert_eq!(s.vault.balance(&owner), 0);

    assert_eq!(
        s.vault.try_set_launch_limits(&(10 * USDC), &(5 * USDC)),
        Err(Ok(VaultError::InvalidParams))
    );
}

#[test]
fn bad_mandates_are_refused() {
    let s = setup();
    let owner = funded_owner(&s, 10 * USDC);
    let agent = Address::generate(&s.env);

    let mut t = terms(&s.env);
    t.daily_cap_usdc = t.max_order_usdc - 1;
    assert_eq!(
        s.vault.try_grant_mandate(&owner, &agent, &t),
        Err(Ok(VaultError::InvalidParams))
    );
    let mut t = terms(&s.env);
    t.price_limits = map![&s.env, (symbol_short!("NVDA"), 0i128)];
    assert_eq!(
        s.vault.try_grant_mandate(&owner, &agent, &t),
        Err(Ok(VaultError::InvalidParams))
    );
    let mut t = terms(&s.env);
    t.route.delivery_recipient = BytesN::from_array(&s.env, &[0u8; 32]);
    assert_eq!(
        s.vault.try_grant_mandate(&owner, &agent, &t),
        Err(Ok(VaultError::InvalidParams))
    );
    let mut t = terms(&s.env);
    t.route.destination_domain = 5; // Solana is not enabled on this entry
    assert_eq!(
        s.vault.try_grant_mandate(&owner, &agent, &t),
        Err(Ok(VaultError::DomainNotAllowed))
    );
    assert_eq!(
        s.vault.try_grant_mandate(&owner, &owner, &terms(&s.env)),
        Err(Ok(VaultError::InvalidParams))
    );
}

#[test]
fn routes_the_entry_would_refuse_are_refused_up_front() {
    let s = setup();
    let owner = funded_owner(&s, 10 * USDC);
    let agent = Address::generate(&s.env);
    let refused = |t: &MandateTerms| {
        assert_eq!(
            s.vault.try_grant_mandate(&owner, &agent, t),
            Err(Ok(VaultError::InvalidParams))
        );
    };

    // Base takes 20-byte EVM addresses: the first 12 bytes must be zero.
    let mut wide = [0u8; 32];
    wide[0] = 0x01;
    wide[31] = 0x09;
    let mut t = terms(&s.env);
    t.route.mint_recipient = BytesN::from_array(&s.env, &wide);
    refused(&t);
    let mut t = terms(&s.env);
    t.route.delivery_recipient = BytesN::from_array(&s.env, &wide);
    refused(&t);

    // Base uses Circle forwarding: the forward fee must be set and within the entry's cap.
    let mut t = terms(&s.env);
    t.route.max_forward_fee = 0;
    refused(&t);
    let mut t = terms(&s.env);
    t.route.max_forward_fee = 5_000_001; // cap is 0.5 USDC
    refused(&t);

    // Plans use the same check.
    let mut p = weekly(&s.env);
    p.route.max_forward_fee = 0;
    assert_eq!(
        s.vault.try_create_plan(&owner, &p),
        Err(Ok(VaultError::InvalidParams))
    );

    // The forward fee cap itself is accepted.
    let mut t = terms(&s.env);
    t.route.max_forward_fee = 5_000_000;
    s.vault.grant_mandate(&owner, &agent, &t);
}

#[test]
fn each_order_passes_circles_current_fee_within_the_owners_ceiling() {
    let s = setup();
    let owner = funded_owner(&s, 100 * USDC);
    let agent = Address::generate(&s.env);
    let nvda = symbol_short!("NVDA");
    s.vault.grant_mandate(&owner, &agent, &terms(&s.env)); // ceiling 0.5 USDC
    let entry = s.vault.vault_config().entry;

    // Forwarding needs a fee, and it may not pass the owner's ceiling.
    assert_eq!(
        s.vault
            .try_execute_agent_buy(&owner, &agent, &nvda, &(10 * USDC), &0, &0),
        Err(Ok(VaultError::InvalidParams))
    );
    assert_eq!(
        s.vault
            .try_execute_agent_buy(&owner, &agent, &nvda, &(10 * USDC), &0, &5_000_001),
        Err(Ok(VaultError::FeeAboveLimit))
    );
    assert_eq!(s.vault.balance(&owner), 100 * USDC);

    // A 0.05 fee leaves Parallax its 0.25; a 0.40 fee covers the whole 0.30 minimum,
    // so the entry keeps nothing. The fee used is the one passed with the order.
    s.vault
        .execute_agent_buy(&owner, &agent, &nvda, &(10 * USDC), &0, &FWD);
    assert_eq!(s.usdc.balance(&entry), 2_500_000);
    s.vault
        .execute_agent_buy(&owner, &agent, &nvda, &(10 * USDC), &0, &4_000_000);
    assert_eq!(s.usdc.balance(&entry), 2_500_000);
    assert_eq!(s.vault.balance(&owner), 80 * USDC);
    assert_eq!(s.usdc.balance(&s.vault_id), 80 * USDC);

    // Plans use the same ceiling; whoever runs one cannot pass a higher fee.
    let id = s.vault.create_plan(&owner, &weekly(&s.env));
    s.env.ledger().with_mut(|l| l.timestamp = T0 + 3_600);
    assert_eq!(
        s.vault.try_run_plan(&owner, &id, &5_000_001),
        Err(Ok(VaultError::FeeAboveLimit))
    );
    s.vault.run_plan(&owner, &id, &FWD);
}

#[test]
fn only_the_admin_sets_limits_and_hands_over_admin() {
    let s = setup();
    s.vault.set_launch_limits(&(50 * USDC), &(200 * USDC));
    assert_eq!(s.env.auths()[0].0, s.admin);
    let l = s.vault.launch_limits();
    assert_eq!(l.max_order_usdc, 50 * USDC);
    assert_eq!(l.max_daily_per_owner_usdc, 200 * USDC);

    let next = Address::generate(&s.env);
    s.vault.set_admin(&next);
    assert_eq!(s.env.auths()[0].0, s.admin);
    assert_eq!(s.vault.vault_config().admin, next);

    // From now on the new admin signs.
    s.vault.set_paused(&true);
    assert_eq!(s.env.auths()[0].0, next);
}

#[test]
fn fee_above_the_owners_limit_is_refused() {
    let s = setup();
    let owner = funded_owner(&s, 50 * USDC);
    let agent = Address::generate(&s.env);
    let mut t = terms(&s.env);
    t.route.max_fee_usdc = 2_000_000; // 0.20 USDC; the entry charges 0.30
    s.vault.grant_mandate(&owner, &agent, &t);
    assert_eq!(
        s.vault.try_execute_agent_buy(
            &owner,
            &agent,
            &symbol_short!("NVDA"),
            &(10 * USDC),
            &0,
            &FWD
        ),
        Err(Ok(VaultError::FeeAboveLimit))
    );
    assert_eq!(s.vault.balance(&owner), 50 * USDC);
}

fn weekly(env: &Env) -> PlanTerms {
    PlanTerms {
        ticker: symbol_short!("NVDA"),
        amount_usdc: 10 * USDC,
        max_price_usdc: NVDA_MAX_PRICE,
        interval_secs: 7 * 86_400,
        first_run_at: T0 + 3_600,
        end_at: T0 + 60 * 86_400,
        route: route(env),
    }
}

#[test]
fn auto_invest_plan_runs_once_per_interval_with_no_signature() {
    let s = setup();
    let owner = funded_owner(&s, 100 * USDC);
    let id = s.vault.create_plan(&owner, &weekly(&s.env));
    assert_eq!(s.vault.plans(&owner).len(), 1);

    // Nobody signs run_plan: the vault must authorize its own inner steps.
    s.env.mock_auths(&[]);
    assert_eq!(
        s.vault.try_run_plan(&owner, &id, &FWD),
        Err(Ok(VaultError::PlanNotDue))
    );

    s.env.ledger().with_mut(|l| l.timestamp = T0 + 3_600);
    let r = s.vault.run_plan(&owner, &id, &FWD);
    assert_eq!(r.source, OrderSource::Plan(id));
    assert_eq!(r.spent_usdc, 10 * USDC);
    assert_eq!(r.min_shares_wad, TEN_NET_BURNED * WAD / NVDA_MAX_PRICE);
    assert_eq!(s.vault.balance(&owner), 90 * USDC);
    assert_eq!(
        s.vault.try_run_plan(&owner, &id, &FWD),
        Err(Ok(VaultError::PlanNotDue))
    );

    // Missed weeks do not pile up: one purchase, then the next one a week later.
    s.env
        .ledger()
        .with_mut(|l| l.timestamp = T0 + 3_600 + 21 * 86_400);
    s.vault.run_plan(&owner, &id, &FWD);
    assert_eq!(
        s.vault.try_run_plan(&owner, &id, &FWD),
        Err(Ok(VaultError::PlanNotDue))
    );
    assert_eq!(
        s.vault.get_plan(&owner, &id).unwrap().next_run_at,
        T0 + 3_600 + 28 * 86_400
    );
    assert_eq!(s.vault.balance(&owner), 80 * USDC);
    assert_eq!(s.usdc.balance(&s.vault_id), 80 * USDC);
}

#[test]
fn plans_pause_cancel_and_end() {
    let s = setup();
    let owner = funded_owner(&s, 100 * USDC);
    let id = s.vault.create_plan(&owner, &weekly(&s.env));
    s.env.ledger().with_mut(|l| l.timestamp = T0 + 3_600);

    s.vault.pause_plan(&owner, &id, &true);
    assert_eq!(s.env.auths()[0].0, owner);
    assert_eq!(
        s.vault.try_run_plan(&owner, &id, &FWD),
        Err(Ok(VaultError::PlanPaused))
    );
    s.vault.pause_plan(&owner, &id, &false);
    s.vault.run_plan(&owner, &id, &FWD);

    s.env.ledger().with_mut(|l| l.timestamp = T0 + 61 * 86_400);
    assert_eq!(
        s.vault.try_run_plan(&owner, &id, &FWD),
        Err(Ok(VaultError::PlanEnded))
    );

    s.vault.cancel_plan(&owner, &id);
    assert_eq!(s.env.auths()[0].0, owner);
    assert_eq!(s.vault.plans(&owner).len(), 0);
    assert_eq!(
        s.vault.try_run_plan(&owner, &id, &FWD),
        Err(Ok(VaultError::PlanNotFound))
    );

    let mut daily = weekly(&s.env);
    daily.first_run_at = T0 + 61 * 86_400;
    daily.end_at = T0 + 90 * 86_400;
    daily.interval_secs = 3_600; // shorter than a day
    assert_eq!(
        s.vault.try_create_plan(&owner, &daily),
        Err(Ok(VaultError::InvalidParams))
    );
}

#[test]
fn a_plan_cannot_spend_past_the_owners_balance() {
    let s = setup();
    let owner = funded_owner(&s, 15 * USDC);
    let id = s.vault.create_plan(&owner, &weekly(&s.env));
    s.env.ledger().with_mut(|l| l.timestamp = T0 + 3_600);
    s.vault.run_plan(&owner, &id, &FWD);
    s.env
        .ledger()
        .with_mut(|l| l.timestamp = T0 + 3_600 + 7 * 86_400);
    assert_eq!(
        s.vault.try_run_plan(&owner, &id, &FWD),
        Err(Ok(VaultError::InsufficientBalance))
    );
    assert_eq!(s.vault.balance(&owner), 5 * USDC);
}
