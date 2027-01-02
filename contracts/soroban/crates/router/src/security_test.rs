extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        storage::Persistent as _, Address as _, AuthorizedFunction, AuthorizedInvocation, Events,
        MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    xdr::ToXdr,
    Event, IntoVal, Symbol, Val,
};

struct S {
    env: Env,
    id: Address,
    r: ParallaxRouterClient<'static>,
    admin: Address,
    usdc: Address,
    xlm: Address,
    nvda: Address,
}

fn setup() -> S {
    let env = Env::default();
    let admin = Address::generate(&env);
    let issuer = Address::generate(&env);
    let usdc = env
        .register_stellar_asset_contract_v2(issuer.clone())
        .address();
    let xlm = env
        .register_stellar_asset_contract_v2(issuer.clone())
        .address();
    let nvda = env.register_stellar_asset_contract_v2(issuer).address();
    let id = env.register(ParallaxRouter, (&admin, &usdc));
    let r = ParallaxRouterClient::new(&env, &id);
    S {
        env,
        id,
        r,
        admin,
        usdc,
        xlm,
        nvda,
    }
}

fn call(
    env: &Env,
    id: &Address,
    f: &str,
    args: soroban_sdk::Vec<Val>,
    subs: std::vec::Vec<AuthorizedInvocation>,
) -> AuthorizedInvocation {
    AuthorizedInvocation {
        function: AuthorizedFunction::Contract((id.clone(), Symbol::new(env, f), args)),
        sub_invocations: subs,
    }
}

#[test]
fn nobody_can_take_inventory_through_execute_route() {
    let s = setup();
    let attacker = Address::generate(&s.env);
    s.env.mock_all_auths();
    s.r.set_rate(&s.nvda, &1_400_000_000);
    StellarAssetClient::new(&s.env, &s.nvda).mint(&s.id, &10_000_000);
    let route = Bytes::new(&s.env);

    // No caller configured: refused outright, whoever signs.
    assert_eq!(
        s.r.try_execute_route(&s.nvda, &1_400_000_000, &attacker, &route),
        Err(Ok(ParallaxError::RouterNotAllowlisted))
    );

    // With the book configured, a stranger's signature is not enough.
    let book = Address::generate(&s.env);
    s.r.set_route_caller(&book);
    let args: soroban_sdk::Vec<Val> = (
        s.nvda.clone(),
        1_400_000_000i128,
        attacker.clone(),
        route.clone(),
    )
        .into_val(&s.env);
    let client = ParallaxRouterClient::new(&s.env, &s.id);
    assert!(client
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &s.id,
                fn_name: "execute_route",
                args,
                sub_invokes: &[]
            },
        }])
        .try_execute_route(&s.nvda, &1_400_000_000, &attacker, &route)
        .is_err());
    assert_eq!(TokenClient::new(&s.env, &s.nvda).balance(&s.id), 10_000_000);
    assert_eq!(TokenClient::new(&s.env, &s.nvda).balance(&attacker), 0);

    // The configured caller's authorization is exactly what the route needs.
    s.env.mock_all_auths();
    let out = s.r.execute_route(&s.nvda, &1_400_000_000, &book, &route);
    assert_eq!(out, 10_000_000);
    assert_eq!(
        s.env.auths(),
        std::vec![(
            book.clone(),
            call(
                &s.env,
                &s.id,
                "execute_route",
                (s.nvda.clone(), 1_400_000_000i128, book.clone(), route).into_val(&s.env),
                std::vec![]
            )
        )]
    );
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [RouteExecuted {
            token_out: s.nvda.clone(),
            recipient: book,
            amount_in: 1_400_000_000,
            amount_out: 10_000_000
        }
        .to_xdr(&s.env, &s.id)]
    );
}

#[test]
fn admin_calls_need_exactly_the_admin() {
    let s = setup();
    s.env.mock_all_auths();
    s.r.set_rate(&s.xlm, &1_400_000);
    assert_eq!(
        s.env.auths(),
        std::vec![(
            s.admin.clone(),
            call(
                &s.env,
                &s.id,
                "set_rate",
                (s.xlm.clone(), 1_400_000i128).into_val(&s.env),
                std::vec![]
            )
        )]
    );
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [RouterRateUpdated {
            stock_token: s.xlm.clone(),
            price_usdc_stroops: 1_400_000
        }
        .to_xdr(&s.env, &s.id)]
    );
    let ttl = s.env.as_contract(&s.id, || {
        s.env
            .storage()
            .persistent()
            .get_ttl(&RouterDataKey::TokenPriceUsdc(s.xlm.clone()))
    });
    assert!(ttl >= PERSISTENT_TTL_THRESHOLD);

    let book = Address::generate(&s.env);
    s.r.set_route_caller(&book);
    assert_eq!(
        s.env.auths(),
        std::vec![(
            s.admin.clone(),
            call(
                &s.env,
                &s.id,
                "set_route_caller",
                (book.clone(),).into_val(&s.env),
                std::vec![]
            )
        )]
    );
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [RouteCallerUpdated {
            caller: book.clone()
        }
        .to_xdr(&s.env, &s.id)]
    );
    assert_eq!(s.r.route_caller(), Some(book));

    let attacker = Address::generate(&s.env);
    let client = ParallaxRouterClient::new(&s.env, &s.id);
    let args: soroban_sdk::Vec<Val> = (attacker.clone(),).into_val(&s.env);
    assert!(client
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &s.id,
                fn_name: "set_route_caller",
                args,
                sub_invokes: &[]
            },
        }])
        .try_set_route_caller(&attacker)
        .is_err());
    let args: soroban_sdk::Vec<Val> = (s.usdc.clone(), attacker.clone(), 1i128).into_val(&s.env);
    assert!(client
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &s.id,
                fn_name: "withdraw",
                args,
                sub_invokes: &[]
            },
        }])
        .try_withdraw(&s.usdc, &attacker, &1)
        .is_err());
    let args: soroban_sdk::Vec<Val> = (s.nvda.clone(), 1i128).into_val(&s.env);
    assert!(client
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &s.id,
                fn_name: "set_rate",
                args,
                sub_invokes: &[]
            },
        }])
        .try_set_rate(&s.nvda, &1)
        .is_err());
}

#[test]
fn a_swap_is_signed_by_the_user_for_exactly_the_amount_moved() {
    let s = setup();
    s.env.mock_all_auths();
    s.r.set_rate(&s.xlm, &1_400_000); // 1 XLM = $0.14
    let user = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &s.xlm).mint(&user, &1_000_000_000); // 100 XLM
    StellarAssetClient::new(&s.env, &s.usdc).mint(&s.id, &1_000_000_000);

    let out =
        s.r.swap_asset_to_usdc(&user, &s.xlm, &1_000_000_000, &140_000_000);
    assert_eq!(out, 140_000_000);
    assert_eq!(
        s.env.auths(),
        std::vec![(
            user.clone(),
            call(
                &s.env,
                &s.id,
                "swap_asset_to_usdc",
                (
                    user.clone(),
                    s.xlm.clone(),
                    1_000_000_000i128,
                    140_000_000i128
                )
                    .into_val(&s.env),
                std::vec![call(
                    &s.env,
                    &s.xlm,
                    "transfer",
                    (user.clone(), s.id.clone(), 1_000_000_000i128).into_val(&s.env),
                    std::vec![]
                )]
            )
        )]
    );
    assert_eq!(
        TokenClient::new(&s.env, &s.usdc).balance(&user),
        140_000_000
    );
}

#[test]
fn bad_swaps_are_refused_before_any_money_moves() {
    let s = setup();
    s.env.mock_all_auths();
    let user = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &s.xlm).mint(&user, &1_000_000_000);

    assert_eq!(
        s.r.try_set_rate(&s.xlm, &0),
        Err(Ok(ParallaxError::InvalidParams))
    );
    assert_eq!(
        s.r.try_swap_asset_to_usdc(&user, &s.xlm, &1, &0),
        Err(Ok(ParallaxError::UnknownWrapper))
    );
    s.r.set_rate(&s.xlm, &1_400_000);
    assert_eq!(
        s.r.try_swap_asset_to_usdc(&user, &s.xlm, &0, &0),
        Err(Ok(ParallaxError::InvalidParams))
    );
    assert_eq!(
        s.r.try_swap_asset_to_usdc(&user, &s.xlm, &1, &-1),
        Err(Ok(ParallaxError::InvalidParams))
    );
    assert_eq!(
        s.r.try_swap_asset_to_usdc(&user, &s.usdc, &1, &0),
        Err(Ok(ParallaxError::InvalidParams))
    );
    // The floor: 100 XLM is $14, asking for $15 fails.
    assert_eq!(
        s.r.try_swap_asset_to_usdc(&user, &s.xlm, &1_000_000_000, &150_000_000),
        Err(Ok(ParallaxError::SellFloorNotMet))
    );
    // Dust that rounds to zero is refused, not sent as a zero transfer.
    assert_eq!(
        s.r.try_swap_asset_to_usdc(&user, &s.xlm, &1, &0),
        Err(Ok(ParallaxError::SellFloorNotMet))
    );
    assert_eq!(
        s.r.try_burn_stock_to_xlm(&user, &s.xlm, &s.xlm, &1, &0),
        Err(Ok(ParallaxError::InvalidParams))
    );
    assert_eq!(
        s.r.try_withdraw(&s.usdc, &user, &0),
        Err(Ok(ParallaxError::InvalidParams))
    );
    assert_eq!(
        TokenClient::new(&s.env, &s.xlm).balance(&user),
        1_000_000_000
    );

    // Sell path: route data that is not an address is refused (the host stops the call).
    let book = Address::generate(&s.env);
    s.r.set_route_caller(&book);
    assert!(s
        .r
        .try_execute_route(&s.usdc, &1, &book, &Bytes::from_array(&s.env, &[1, 2, 3]))
        .is_err());
    assert_eq!(
        s.r.try_execute_route(&s.usdc, &1, &book, &s.nvda.clone().to_xdr(&s.env)),
        Err(Ok(ParallaxError::UnknownWrapper))
    );
}
