#![no_std]

//! Permissionless Soroban Protocol 30 (`soroban-sdk 30.0.0`) reverse-delivery receiver.
//!
//! Eliminates server relayer custody for Base -> Stellar direct `XLM` settlement:
//! 1. Calls Circle's `CctpForwarder::mint_and_forward` (or receives escrowed USDC) and measures
//!    the exact native Circle USDC minted into this contract.
//! 2. Atomically swaps 100% of the received USDC -> native XLM through the immutable pinned
//!    Aquarius Constant-Product pool (`CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE`),
//!    enforcing the caller/user `min_xlm_out` floor on-chain.
//! 3. Transfers 100% of the swapped native XLM directly to `recipient` with zero admin key and
//!    zero residual dust.

use parallax_types::{INSTANCE_TTL_EXTEND_TO, INSTANCE_TTL_THRESHOLD};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contractevent, contractimpl, contracttype, symbol_short, token, vec,
    Address, Bytes, Env, IntoVal, Vec,
};

#[contractclient(name = "AquariusPoolClient")]
pub trait AquariusPoolInterface {
    fn get_tokens(env: Env) -> Vec<Address>;
    fn estimate_swap(env: Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128;
    fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128;
}

#[contractclient(name = "CctpForwarderClient")]
pub trait CctpForwarderInterface {
    fn mint_and_forward(env: Env, message: Bytes, attestation: Bytes);
}

#[contracttype]
#[derive(Clone)]
pub enum ReceiverKey {
    Config,
}

#[contracttype]
#[derive(Clone)]
pub struct ReceiverConfig {
    pub usdc: Address,
    pub xlm: Address,
    pub aquarius_pool: Address,
    pub cctp_forwarder: Address,
    pub usdc_idx: u32,
    pub xlm_idx: u32,
}

#[contractevent(topics = ["PRLX_XLM"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct XlmAutoDelivered {
    #[topic]
    pub recipient: Address,
    pub usdc_in: i128,
    pub xlm_out: i128,
}

#[contract]
pub struct ParallaxCctpXlmReceiver;

impl ParallaxCctpXlmReceiver {
    fn load_config(env: &Env) -> ReceiverConfig {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
        env.storage()
            .instance()
            .get(&ReceiverKey::Config)
            .expect("receiver not initialized")
    }

    fn authorize_pool_transfer(env: &Env, cfg: &ReceiverConfig, me: &Address, usdc_amount: i128) {
        env.authorize_as_current_contract(vec![
            env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: cfg.usdc.clone(),
                    fn_name: symbol_short!("transfer"),
                    args: (me.clone(), cfg.aquarius_pool.clone(), usdc_amount).into_val(env),
                },
                sub_invocations: vec![env],
            }),
        ]);
    }
}

#[contractimpl]
impl ParallaxCctpXlmReceiver {
    /// Immutable zero-admin constructor pinning Circle USDC, native XLM SAC, Aquarius pool,
    /// and Circle CctpForwarder. Automatically discovers `usdc_idx` and `xlm_idx` on-chain.
    pub fn __constructor(
        env: Env,
        usdc: Address,
        xlm: Address,
        aquarius_pool: Address,
        cctp_forwarder: Address,
    ) {
        assert!(usdc != xlm, "usdc and xlm must differ");

        let pool = AquariusPoolClient::new(&env, &aquarius_pool);
        let tokens = pool.get_tokens();
        assert!(tokens.len() == 2, "pool must have 2 tokens");

        let t0 = tokens.get(0).unwrap();
        let t1 = tokens.get(1).unwrap();
        let (usdc_idx, xlm_idx) = if t0 == usdc && t1 == xlm {
            (0u32, 1u32)
        } else if t0 == xlm && t1 == usdc {
            (1u32, 0u32)
        } else {
            panic!("aquarius pool tokens do not match usdc/xlm");
        };

        let cfg = ReceiverConfig {
            usdc,
            xlm,
            aquarius_pool,
            cctp_forwarder,
            usdc_idx,
            xlm_idx,
        };
        env.storage().instance().set(&ReceiverKey::Config, &cfg);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    pub fn config(env: Env) -> ReceiverConfig {
        Self::load_config(&env)
    }

    /// Read-only live Aquarius estimate of native XLM received for `usdc_amount` stroops.
    pub fn quote_usdc_to_xlm(env: Env, usdc_amount: u128) -> u128 {
        let cfg = Self::load_config(&env);
        let pool = AquariusPoolClient::new(&env, &cfg.aquarius_pool);
        pool.estimate_swap(&cfg.usdc_idx, &cfg.xlm_idx, &usdc_amount)
    }

    /// Permissionless atomic Circle CCTP V2 mint -> Aquarius USDC->XLM swap -> direct XLM delivery.
    /// Zero relayer trust: measures the exact Circle USDC minted during `mint_and_forward`, swaps
    /// 100% through the pinned Aquarius pool with `min_xlm_out` floor, and sends XLM directly to `recipient`.
    pub fn mint_and_swap_to_xlm(
        env: Env,
        recipient: Address,
        cctp_message: Bytes,
        cctp_attestation: Bytes,
        min_xlm_out: u128,
    ) -> i128 {
        let cfg = Self::load_config(&env);
        let me = env.current_contract_address();
        let usdc_client = token::Client::new(&env, &cfg.usdc);
        let xlm_client = token::Client::new(&env, &cfg.xlm);

        let usdc_before = usdc_client.balance(&me);
        let fwd = CctpForwarderClient::new(&env, &cfg.cctp_forwarder);
        fwd.mint_and_forward(&cctp_message, &cctp_attestation);

        let usdc_after = usdc_client.balance(&me);
        let usdc_minted = usdc_after - usdc_before;
        assert!(usdc_minted > 0, "no usdc minted by cctp forwarder");

        Self::authorize_pool_transfer(&env, &cfg, &me, usdc_minted);
        let pool = AquariusPoolClient::new(&env, &cfg.aquarius_pool);
        let xlm_out_u128 = pool.swap(
            &me,
            &cfg.usdc_idx,
            &cfg.xlm_idx,
            &(usdc_minted as u128),
            &min_xlm_out,
        );
        let xlm_out = i128::try_from(xlm_out_u128).expect("xlm overflow");
        assert!(xlm_out > 0, "zero xlm output");

        xlm_client.transfer(&me, &recipient, &xlm_out);
        XlmAutoDelivered {
            recipient,
            usdc_in: usdc_minted,
            xlm_out,
        }
        .publish(&env);

        xlm_out
    }

    /// Direct user-authorized atomic USDC -> XLM swap via pinned Aquarius pool straight to `recipient`.
    pub fn swap_usdc_to_xlm(
        env: Env,
        user: Address,
        recipient: Address,
        usdc_amount: i128,
        min_xlm_out: u128,
    ) -> i128 {
        user.require_auth();
        assert!(usdc_amount > 0, "usdc_amount must be positive");

        let cfg = Self::load_config(&env);
        let me = env.current_contract_address();
        let usdc_client = token::Client::new(&env, &cfg.usdc);
        let xlm_client = token::Client::new(&env, &cfg.xlm);

        usdc_client.transfer(&user, &me, &usdc_amount);

        Self::authorize_pool_transfer(&env, &cfg, &me, usdc_amount);
        let pool = AquariusPoolClient::new(&env, &cfg.aquarius_pool);
        let xlm_out_u128 = pool.swap(
            &me,
            &cfg.usdc_idx,
            &cfg.xlm_idx,
            &(usdc_amount as u128),
            &min_xlm_out,
        );
        let xlm_out = i128::try_from(xlm_out_u128).expect("xlm overflow");
        assert!(xlm_out > 0, "zero xlm output");

        xlm_client.transfer(&me, &recipient, &xlm_out);
        XlmAutoDelivered {
            recipient,
            usdc_in: usdc_amount,
            xlm_out,
        }
        .publish(&env);

        xlm_out
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use parallax_mock_aquarius_pool::MockAquariusPool;
    use soroban_sdk::{testutils::Address as _, Env};

    #[contract]
    pub struct MockCctpForwarder;

    #[contracttype]
    #[derive(Clone)]
    enum FwdKey {
        Usdc,
        Target,
        NextMint,
    }

    #[contractimpl]
    impl MockCctpForwarder {
        pub fn __constructor(env: Env, usdc: Address) {
            env.storage().instance().set(&FwdKey::Usdc, &usdc);
        }

        pub fn set_next_mint(env: Env, target: Address, amount: i128) {
            env.storage().instance().set(&FwdKey::Target, &target);
            env.storage().instance().set(&FwdKey::NextMint, &amount);
        }

        pub fn mint_and_forward(env: Env, _message: Bytes, _attestation: Bytes) {
            let usdc: Address = env.storage().instance().get(&FwdKey::Usdc).unwrap();
            let target: Address = env.storage().instance().get(&FwdKey::Target).unwrap();
            let amt: i128 = env.storage().instance().get(&FwdKey::NextMint).unwrap();
            if amt > 0 {
                let me = env.current_contract_address();
                token::Client::new(&env, &usdc).transfer(&me, &target, &amt);
            }
        }
    }

    fn setup() -> (
        Env,
        Address,
        Address,
        Address,
        Address,
        ParallaxCctpXlmReceiverClient<'static>,
        MockCctpForwarderClient<'static>,
    ) {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let usdc_sac = env.register_stellar_asset_contract_v2(admin.clone());
        let xlm_sac = env.register_stellar_asset_contract_v2(admin.clone());
        let usdc_id = usdc_sac.address();
        let xlm_id = xlm_sac.address();

        // Register Aquarius pool with (XLM, USDC) order (matching Mainnet CA6PU...CJBE)
        let pool_id = env.register(MockAquariusPool, (&xlm_id, &usdc_id));
        // Seed pool liquidity: 100,000 XLM and 11,000 USDC (~$0.11/XLM)
        token::StellarAssetClient::new(&env, &xlm_id).mint(&pool_id, &(100_000 * 10_000_000));
        token::StellarAssetClient::new(&env, &usdc_id).mint(&pool_id, &(11_000 * 10_000_000));

        let fwd_id = env.register(MockCctpForwarder, (&usdc_id,));
        token::StellarAssetClient::new(&env, &usdc_id).mint(&fwd_id, &(10_000 * 10_000_000));
        let fwd_client = MockCctpForwarderClient::new(&env, &fwd_id);

        let receiver_id = env.register(
            ParallaxCctpXlmReceiver,
            (&usdc_id, &xlm_id, &pool_id, &fwd_id),
        );
        let receiver_client = ParallaxCctpXlmReceiverClient::new(&env, &receiver_id);

        (env, usdc_id, xlm_id, receiver_id, fwd_id, receiver_client, fwd_client)
    }

    #[test]
    fn test_mint_and_swap_to_xlm_permissionless_zero_residual() {
        let (env, usdc_id, xlm_id, receiver_id, _fwd_id, receiver, fwd) = setup();
        let recipient = Address::generate(&env);

        let usdc_minted: i128 = 25 * 10_000_000; // 25 USDC
        let quoted_xlm = receiver.quote_usdc_to_xlm(&(usdc_minted as u128));
        assert!(quoted_xlm > 220 * 10_000_000);

        fwd.set_next_mint(&receiver_id, &usdc_minted);
        let delivered = receiver.mint_and_swap_to_xlm(
            &recipient,
            &Bytes::from_slice(&env, b"cctp-msg"),
            &Bytes::from_slice(&env, b"iris-att"),
            &quoted_xlm,
        );

        assert_eq!(delivered as u128, quoted_xlm);
        assert_eq!(token::Client::new(&env, &xlm_id).balance(&recipient), delivered);
        assert_eq!(token::Client::new(&env, &usdc_id).balance(&receiver_id), 0);
        assert_eq!(token::Client::new(&env, &xlm_id).balance(&receiver_id), 0);
    }

    #[test]
    #[should_panic(expected = "slippage exceeded")]
    fn test_mint_and_swap_reverts_when_min_xlm_floor_breached() {
        let (env, _usdc_id, _xlm_id, receiver_id, _fwd_id, receiver, fwd) = setup();
        let recipient = Address::generate(&env);

        let usdc_minted: i128 = 10 * 10_000_000;
        let quoted_xlm = receiver.quote_usdc_to_xlm(&(usdc_minted as u128));

        fwd.set_next_mint(&receiver_id, &usdc_minted);
        receiver.mint_and_swap_to_xlm(
            &recipient,
            &Bytes::from_slice(&env, b"cctp-msg"),
            &Bytes::from_slice(&env, b"iris-att"),
            &(quoted_xlm + 1),
        );
    }

    #[test]
    #[should_panic(expected = "no usdc minted")]
    fn test_mint_and_swap_reverts_on_zero_mint() {
        let (env, _usdc_id, _xlm_id, receiver_id, _fwd_id, receiver, fwd) = setup();
        let recipient = Address::generate(&env);

        fwd.set_next_mint(&receiver_id, &0);
        receiver.mint_and_swap_to_xlm(
            &recipient,
            &Bytes::from_slice(&env, b"cctp-msg"),
            &Bytes::from_slice(&env, b"iris-att"),
            &1,
        );
    }

    #[test]
    fn test_direct_user_swap_usdc_to_xlm_works_cleanly() {
        let (env, usdc_id, xlm_id, receiver_id, _fwd_id, receiver, _fwd) = setup();
        let user = Address::generate(&env);
        let recipient = Address::generate(&env);

        let usdc_in: i128 = 5 * 10_000_000;
        token::StellarAssetClient::new(&env, &usdc_id).mint(&user, &usdc_in);
        let expected_xlm = receiver.quote_usdc_to_xlm(&(usdc_in as u128));

        let out = receiver.swap_usdc_to_xlm(&user, &recipient, &usdc_in, &expected_xlm);
        assert_eq!(out as u128, expected_xlm);
        assert_eq!(token::Client::new(&env, &xlm_id).balance(&recipient), out);
        assert_eq!(token::Client::new(&env, &usdc_id).balance(&receiver_id), 0);
    }
}
