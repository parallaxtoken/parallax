//! Fuzzes the live purchase contract's public `quote` with any admin settings and any order.
//! An accepted quote must account for every stroop; anything else must be a named refusal.
#![no_main]

use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use parallax_cctp_entry::{
    CctpEntryError, ParallaxCctpEntry, ParallaxCctpEntryClient, DOMAIN_BASE, DOMAIN_STELLAR,
};
use parallax_mock_cctp::MockCctpMessenger;
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig},
    Address, Env,
};

#[derive(Arbitrary, Debug)]
struct Input {
    fee_bps: u8,
    min_fee: u32,
    min_transfer: u32,
    span: u64,
    forward: bool,
    max_forward_fee: u32,
    amount: i64,
    forward_fee: i32,
}

fuzz_target!(|i: Input| {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    let fee_bps = (i.fee_bps as u32) % 101;
    let min_fee = (i.min_fee as i128) % 5_0000001;
    let min_transfer = 1_0000000 + (i.min_transfer as i128);
    let max_transfer = min_transfer + (i.span as i128);
    let admin = Address::generate(&env);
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
            &Address::generate(&env),
            fee_bps,
            min_fee,
            min_transfer,
            max_transfer,
        ),
    );
    let e = ParallaxCctpEntryClient::new(&env, &id);
    let max_forward_fee = 1 + (i.max_forward_fee as i128) % 2_0000000;
    e.set_domain(&DOMAIN_BASE, &true, &i.forward, &max_forward_fee, &true);

    let amount = i.amount as i128;
    match e.try_quote(&amount, &DOMAIN_BASE, &(i.forward_fee as i128)) {
        Ok(Ok(q)) => {
            assert_eq!(q.fee + q.net_burned + q.remainder, amount);
            assert_eq!(q.forward_fee + q.wrapper_take, q.fee);
            assert_eq!(q.net_burned % 10, 0);
            assert!((0..10).contains(&q.remainder) && q.net_burned >= 10);
            assert!(q.fee >= min_fee && q.wrapper_take >= 0);
            assert!(amount >= min_transfer && amount <= max_transfer);
            if !i.forward {
                assert_eq!(q.forward_fee, 0);
            }
        }
        Err(Ok(e)) => assert!(matches!(
            e,
            CctpEntryError::AmountOutOfRange
                | CctpEntryError::ForwardFeeInvalid
                | CctpEntryError::NetTooSmall
        )),
        _ => panic!("quote failed without a named error"),
    }
});
