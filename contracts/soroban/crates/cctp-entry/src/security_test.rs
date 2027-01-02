extern crate std;

use super::*;
use parallax_mock_cctp::MockCctpMessenger;
use soroban_sdk::{
    testutils::{
        Address as _, AuthorizedFunction, AuthorizedInvocation, Events, MockAuth, MockAuthInvoke,
    },
    Event, IntoVal, Val,
};

struct S {
    env: Env,
    id: Address,
    e: ParallaxCctpEntryClient<'static>,
    admin: Address,
}

fn setup() -> S {
    let env = Env::default();
    let admin = Address::generate(&env);
    let fee_recipient = Address::generate(&env);
    let usdc = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let messenger = env.register(MockCctpMessenger, (DOMAIN_STELLAR,));
    let id = env.register(
        ParallaxCctpEntry,
        (
            &admin,
            &usdc,
            &messenger,
            &fee_recipient,
            10u32,
            100_000i128,
            10_000_000i128,
            1_000_000_0000000i128,
        ),
    );
    let e = ParallaxCctpEntryClient::new(&env, &id);
    S { env, id, e, admin }
}

fn admin_call(
    s: &S,
    f: &str,
    args: soroban_sdk::Vec<Val>,
) -> std::vec::Vec<(Address, AuthorizedInvocation)> {
    std::vec![(
        s.admin.clone(),
        AuthorizedInvocation {
            function: AuthorizedFunction::Contract((s.id.clone(), Symbol::new(&s.env, f), args)),
            sub_invocations: std::vec![],
        }
    )]
}

#[test]
fn each_admin_change_needs_exactly_the_admin_and_is_announced() {
    let s = setup();
    s.env.mock_all_auths();

    s.e.set_domain(&DOMAIN_BASE, &true, &true, &5_000_000i128, &true);
    assert_eq!(
        s.env.auths(),
        admin_call(
            &s,
            "set_domain",
            (DOMAIN_BASE, true, true, 5_000_000i128, true).into_val(&s.env)
        )
    );
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [CctpDomainConfigured {
            domain: DOMAIN_BASE,
            evm_style: true,
            forward: true,
            max_forward_fee: 5_000_000,
            enabled: true
        }
        .to_xdr(&s.env, &s.id)]
    );

    s.e.set_paused(&true);
    assert_eq!(
        s.env.auths(),
        admin_call(&s, "set_paused", (true,).into_val(&s.env))
    );
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [CctpPauseChanged { paused: true }.to_xdr(&s.env, &s.id)]
    );

    let next = Address::generate(&s.env);
    s.e.set_admin(&next);
    assert_eq!(
        s.env.auths(),
        admin_call(&s, "set_admin", (next.clone(),).into_val(&s.env))
    );
    assert_eq!(
        s.env.events().all().filter_by_contract(&s.id),
        [CctpAdminChanged {
            new_admin: next.clone()
        }
        .to_xdr(&s.env, &s.id)]
    );

    // The old admin has no power left; the new one has it.
    s.e.set_paused(&false);
    assert_eq!(s.env.auths()[0].0, next);
}

#[test]
fn a_stranger_cannot_change_anything() {
    let s = setup();
    let attacker = Address::generate(&s.env);
    let c = ParallaxCctpEntryClient::new(&s.env, &s.id);
    let mock = |f: &'static str, args: soroban_sdk::Vec<Val>| (f, args);

    let cases = [
        mock("set_admin", (attacker.clone(),).into_val(&s.env)),
        mock("set_paused", (true,).into_val(&s.env)),
        mock(
            "set_domain",
            (DOMAIN_BASE, true, false, 0i128, true).into_val(&s.env),
        ),
        mock("withdraw_fees", (1i128,).into_val(&s.env)),
    ];
    for (f, args) in cases.iter() {
        let auth = [MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &s.id,
                fn_name: f,
                args: args.clone(),
                sub_invokes: &[],
            },
        }];
        let c = c.mock_auths(&auth);
        let refused = match *f {
            "set_admin" => c.try_set_admin(&attacker).is_err(),
            "set_paused" => c.try_set_paused(&true).is_err(),
            "set_domain" => c
                .try_set_domain(&DOMAIN_BASE, &true, &false, &0, &true)
                .is_err(),
            _ => c.try_withdraw_fees(&1).is_err(),
        };
        assert!(refused, "{f} accepted a stranger's signature");
    }
    let wasm = BytesN::from_array(&s.env, &[7u8; 32]);
    let args: soroban_sdk::Vec<Val> = (wasm.clone(),).into_val(&s.env);
    assert!(c
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &s.id,
                fn_name: "upgrade",
                args,
                sub_invokes: &[]
            },
        }])
        .try_upgrade(&wasm)
        .is_err());

    assert_eq!(s.e.domain_cfg(&DOMAIN_BASE), None);
    let paused: bool = s.env.as_contract(&s.id, || {
        s.env.storage().instance().get(&EntryKey::Paused).unwrap()
    });
    assert!(!paused);
}

#[test]
fn bad_admin_settings_are_refused_with_named_errors() {
    let s = setup();
    s.env.mock_all_auths();
    assert_eq!(
        s.e.try_set_domain(&DOMAIN_STELLAR, &false, &false, &0, &true),
        Err(Ok(CctpEntryError::SelfDomain))
    );
    assert_eq!(
        s.e.try_set_domain(&DOMAIN_BASE, &true, &false, &-1, &true),
        Err(Ok(CctpEntryError::BadParams))
    );
    assert_eq!(
        s.e.try_set_domain(&DOMAIN_BASE, &true, &true, &0, &true),
        Err(Ok(CctpEntryError::BadParams))
    );
    assert_eq!(
        s.e.try_set_domain(
            &DOMAIN_BASE,
            &true,
            &true,
            &(MAX_FORWARD_FEE_CEILING + 1),
            &true
        ),
        Err(Ok(CctpEntryError::BadParams))
    );
    assert_eq!(
        s.e.try_withdraw_fees(&0),
        Err(Ok(CctpEntryError::BadParams))
    );
    assert_eq!(
        s.e.try_withdraw_fees(&1),
        Err(Ok(CctpEntryError::InsufficientAccruedFees))
    );
    // A disabled or unknown route quotes nothing.
    assert_eq!(
        s.e.try_quote(&100_0000000, &DOMAIN_BASE, &0),
        Err(Ok(CctpEntryError::DomainNotAllowed))
    );
    s.e.set_domain(&DOMAIN_BASE, &true, &false, &0, &false);
    assert_eq!(
        s.e.try_quote(&100_0000000, &DOMAIN_BASE, &0),
        Err(Ok(CctpEntryError::DomainNotAllowed))
    );
}
