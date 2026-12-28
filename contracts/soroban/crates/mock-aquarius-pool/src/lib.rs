#![no_std]

//! Testnet-only Aquarius Constant-Product Pool twin matching the exact Mainnet Aquarius
//! XLM/USDC pool ABI (`CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE`):
//! `get_tokens()`, `get_reserves()`, `estimate_swap(in_idx, out_idx, in_amount)`,
//! `swap(user, in_idx, out_idx, in_amount, out_min) -> u128`.
//! Never deployed or used on Mainnet — Mainnet binds directly to Aquarius's live pool.

use parallax_types::{INSTANCE_TTL_EXTEND_TO, INSTANCE_TTL_THRESHOLD};
use soroban_sdk::{contract, contractimpl, contracttype, token, vec, Address, Env, Vec};

const FEE_BPS: u128 = 5; // 0.05% matching Aquarius Constant-Product pool
const BPS_DENOM: u128 = 10_000;

#[contracttype]
#[derive(Clone)]
pub enum PoolKey {
    Token0,
    Token1,
}

#[contract]
pub struct MockAquariusPool;

impl MockAquariusPool {
    fn tokens(env: &Env) -> (Address, Address) {
        let t0: Address = env
            .storage()
            .instance()
            .get(&PoolKey::Token0)
            .expect("token0 missing");
        let t1: Address = env
            .storage()
            .instance()
            .get(&PoolKey::Token1)
            .expect("token1 missing");
        (t0, t1)
    }

    fn compute_out(res_in: u128, res_out: u128, in_amount: u128) -> u128 {
        if res_in == 0 || res_out == 0 || in_amount == 0 {
            return 0;
        }
        let amount_in_with_fee = in_amount.checked_mul(BPS_DENOM - FEE_BPS).expect("overflow");
        let numerator = amount_in_with_fee.checked_mul(res_out).expect("overflow");
        let denominator = res_in
            .checked_mul(BPS_DENOM)
            .expect("overflow")
            .checked_add(amount_in_with_fee)
            .expect("overflow");
        numerator / denominator
    }
}

#[contractimpl]
impl MockAquariusPool {
    pub fn __constructor(env: Env, token0: Address, token1: Address) {
        assert!(token0 != token1, "duplicate tokens");
        env.storage().instance().set(&PoolKey::Token0, &token0);
        env.storage().instance().set(&PoolKey::Token1, &token1);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    pub fn get_tokens(env: Env) -> Vec<Address> {
        let (t0, t1) = Self::tokens(&env);
        vec![&env, t0, t1]
    }

    pub fn get_reserves(env: Env) -> Vec<u128> {
        let (t0, t1) = Self::tokens(&env);
        let me = env.current_contract_address();
        let r0 = token::Client::new(&env, &t0).balance(&me).max(0) as u128;
        let r1 = token::Client::new(&env, &t1).balance(&me).max(0) as u128;
        vec![&env, r0, r1]
    }

    pub fn estimate_swap(env: Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128 {
        assert!(
            (in_idx == 0 && out_idx == 1) || (in_idx == 1 && out_idx == 0),
            "invalid indices"
        );
        let (t0, t1) = Self::tokens(&env);
        let me = env.current_contract_address();
        let r0 = token::Client::new(&env, &t0).balance(&me).max(0) as u128;
        let r1 = token::Client::new(&env, &t1).balance(&me).max(0) as u128;
        let (res_in, res_out) = if in_idx == 0 { (r0, r1) } else { (r1, r0) };
        Self::compute_out(res_in, res_out, in_amount)
    }

    pub fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128 {
        user.require_auth();
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
        assert!(
            (in_idx == 0 && out_idx == 1) || (in_idx == 1 && out_idx == 0),
            "invalid indices"
        );
        assert!(in_amount > 0, "in_amount must be positive");

        let (t0, t1) = Self::tokens(&env);
        let (token_in, token_out) = if in_idx == 0 { (t0, t1) } else { (t1, t0) };
        let me = env.current_contract_address();

        let in_client = token::Client::new(&env, &token_in);
        let out_client = token::Client::new(&env, &token_out);

        let res_in = in_client.balance(&me).max(0) as u128;
        let res_out = out_client.balance(&me).max(0) as u128;
        let out_amount = Self::compute_out(res_in, res_out, in_amount);
        assert!(out_amount > 0 && out_amount >= out_min, "slippage exceeded");

        let in_i128 = i128::try_from(in_amount).expect("in_amount overflow");
        let out_i128 = i128::try_from(out_amount).expect("out_amount overflow");

        // Exact same transfer call pattern as live Mainnet Aquarius pools!
        in_client.transfer(&user, &me, &in_i128);
        out_client.transfer(&me, &user, &out_i128);

        out_amount
    }
}
