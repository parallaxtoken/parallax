//! Randomized checks of the fee and burn arithmetic. Every accepted quote must account for
//! each stroop, and every refusal must be one of the named errors.
extern crate std;

use super::*;
use proptest::prelude::*;

proptest! {
    #![proptest_config(ProptestConfig::with_cases(2_000))]

    #[test]
    fn every_quote_accounts_for_every_stroop(
        fee_bps in 0u32..=MAX_FEE_BPS_CEILING,
        min_fee in 0i128..=MAX_MIN_FEE_CEILING,
        min_transfer in MIN_TRANSFER_FLOOR..=100 * MIN_TRANSFER_FLOOR,
        span in 0i128..=1_000_000_0000000i128,
        amount in 0i128..=2_000_000_0000000i128,
        forward in any::<bool>(),
        max_forward_fee in 1i128..=MAX_FORWARD_FEE_CEILING,
        forward_fee in -10i128..=3_0000000i128,
    ) {
        let params = CctpParams { fee_bps, min_fee, min_transfer, max_transfer: min_transfer + span };
        let cfg = DomainCfg { domain: DOMAIN_BASE, evm_style: true, forward, max_forward_fee, enabled: true };
        match ParallaxCctpEntry::compute_quote(&params, &cfg, amount, forward_fee) {
            Ok(q) => {
                prop_assert_eq!(q.amount, amount);
                prop_assert_eq!(q.fee + q.net_burned + q.remainder, amount);
                prop_assert_eq!(q.forward_fee + q.wrapper_take, q.fee);
                prop_assert_eq!(q.net_burned % STROOPS_PER_CANONICAL, 0);
                prop_assert!(q.net_burned >= STROOPS_PER_CANONICAL);
                prop_assert!((0..STROOPS_PER_CANONICAL).contains(&q.remainder));
                prop_assert!(q.wrapper_take >= 0);
                prop_assert!(q.fee >= min_fee);
                prop_assert!(q.fee >= amount * fee_bps as i128 / 10_000);
                prop_assert!(amount >= params.min_transfer && amount <= params.max_transfer);
                if forward {
                    prop_assert!(q.forward_fee > 0 && q.forward_fee <= max_forward_fee);
                    prop_assert!(q.forward_fee <= q.net_burned / 10);
                } else {
                    prop_assert_eq!(q.forward_fee, 0);
                }
            }
            Err(e) => prop_assert!(matches!(
                e,
                CctpEntryError::AmountOutOfRange | CctpEntryError::ForwardFeeInvalid | CctpEntryError::NetTooSmall
            )),
        }
    }
}
