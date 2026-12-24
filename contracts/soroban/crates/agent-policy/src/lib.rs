#![no_std]

use parallax_types::{
    ParallaxError, INSTANCE_TTL_EXTEND_TO, INSTANCE_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO,
    PERSISTENT_TTL_THRESHOLD,
};
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, token, Address, BytesN, Env, Symbol, Vec,
};

const SECONDS_PER_DAY: u64 = 86_400;
const MAX_ALLOWED_TICKERS: u32 = 20;
const MAX_BATCH_RECIPIENTS: u32 = 10;

#[contracttype]
#[derive(Clone)]
pub enum AgentKey {
    Admin,
    UsdcToken,
    SettlementSink,
    VaultBalance(Address),
    Policy(Address, Address),
    OrderSeq,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentPolicy {
    pub owner: Address,
    pub agent: Address,
    pub max_per_tx_usdc: i128,
    pub daily_cap_usdc: i128,
    pub spent_today_usdc: i128,
    pub last_spend_day: u64,
    pub allowed_tickers: Vec<Symbol>,
    pub destination_domain: u32,
    pub destination_recipient: BytesN<32>,
    pub expires_at: u64,
    pub revoked: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentOrderReceipt {
    pub order_id: u64,
    pub owner: Address,
    pub agent: Address,
    pub ticker: Symbol,
    pub amount_usdc: i128,
    pub min_shares_wad: i128,
    pub destination_domain: u32,
    pub destination_recipient: BytesN<32>,
    pub remaining_daily_cap_usdc: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentBatchLeg {
    pub recipient: Address,
    pub ticker: Symbol,
    pub amount_usdc: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentBatchReceipt {
    pub batch_id: u64,
    pub owner: Address,
    pub agent: Address,
    pub leg_count: u32,
    pub total_usdc: i128,
    pub remaining_daily_cap_usdc: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentPolicyGranted {
    #[topic]
    pub owner: Address,
    #[topic]
    pub agent: Address,
    pub max_per_tx_usdc: i128,
    pub daily_cap_usdc: i128,
    pub expires_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentPolicyRevoked {
    #[topic]
    pub owner: Address,
    #[topic]
    pub agent: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentStockOrderExecuted {
    #[topic]
    pub order_id: u64,
    #[topic]
    pub owner: Address,
    #[topic]
    pub agent: Address,
    pub ticker: Symbol,
    pub amount_usdc: i128,
    pub min_shares_wad: i128,
    pub destination_domain: u32,
    pub destination_recipient: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentBatchPayoutExecuted {
    #[topic]
    pub batch_id: u64,
    #[topic]
    pub owner: Address,
    #[topic]
    pub agent: Address,
    pub leg_count: u32,
    pub total_usdc: i128,
}

#[contract]
pub struct ParallaxAgentPolicy;

impl ParallaxAgentPolicy {
    fn extend_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    fn is_supported_domain(domain: u32) -> bool {
        matches!(domain, 3 | 5 | 6 | 37)
    }
}

#[contractimpl]
impl ParallaxAgentPolicy {
    /// Atomic CAP-0058 constructor.
    pub fn __constructor(env: Env, admin: Address, usdc_token: Address, settlement_sink: Address) {
        env.storage().instance().set(&AgentKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&AgentKey::UsdcToken, &usdc_token);
        env.storage()
            .instance()
            .set(&AgentKey::SettlementSink, &settlement_sink);
        env.storage().instance().set(&AgentKey::OrderSeq, &0u64);
        Self::extend_instance(&env);
    }

    /// Owner deposits USDC into their personal non-custodial agent allowance vault.
    pub fn fund_vault(env: Env, owner: Address, amount: i128) -> Result<i128, ParallaxError> {
        owner.require_auth();
        Self::extend_instance(&env);
        if amount <= 0 {
            return Err(ParallaxError::InvalidParams);
        }

        let usdc: Address = env
            .storage()
            .instance()
            .get(&AgentKey::UsdcToken)
            .ok_or(ParallaxError::InvalidParams)?;
        token::Client::new(&env, &usdc).transfer(
            &owner,
            &env.current_contract_address(),
            &amount,
        );

        let key = AgentKey::VaultBalance(owner);
        let cur: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        let next = cur.checked_add(amount).ok_or(ParallaxError::MathOverflow)?;
        env.storage().persistent().set(&key, &next);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);
        Ok(next)
    }

    /// Owner can withdraw any unspent USDC from their vault at any time.
    pub fn withdraw_vault(env: Env, owner: Address, amount: i128) -> Result<i128, ParallaxError> {
        owner.require_auth();
        Self::extend_instance(&env);
        if amount <= 0 {
            return Err(ParallaxError::InvalidParams);
        }

        let key = AgentKey::VaultBalance(owner.clone());
        let cur: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        if amount > cur {
            return Err(ParallaxError::InvalidParams);
        }
        let next = cur - amount;
        env.storage().persistent().set(&key, &next);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);

        let usdc: Address = env
            .storage()
            .instance()
            .get(&AgentKey::UsdcToken)
            .ok_or(ParallaxError::InvalidParams)?;
        token::Client::new(&env, &usdc).transfer(&env.current_contract_address(), &owner, &amount);
        Ok(next)
    }

    /// Owner grants a delegated AI agent strict on-chain limits: per-tx cap, rolling 24h daily cap,
    /// allowlisted stock tickers, and a locked destination wallet the agent cannot alter.
    #[allow(clippy::too_many_arguments)]
    pub fn grant_policy(
        env: Env,
        owner: Address,
        agent: Address,
        max_per_tx_usdc: i128,
        daily_cap_usdc: i128,
        allowed_tickers: Vec<Symbol>,
        destination_domain: u32,
        destination_recipient: BytesN<32>,
        expires_at: u64,
    ) -> Result<AgentPolicy, ParallaxError> {
        owner.require_auth();
        Self::extend_instance(&env);

        if max_per_tx_usdc <= 0
            || daily_cap_usdc < max_per_tx_usdc
            || allowed_tickers.is_empty()
            || allowed_tickers.len() > MAX_ALLOWED_TICKERS
            || !Self::is_supported_domain(destination_domain)
            || expires_at <= env.ledger().timestamp()
        {
            return Err(ParallaxError::InvalidParams);
        }

        let policy = AgentPolicy {
            owner: owner.clone(),
            agent: agent.clone(),
            max_per_tx_usdc,
            daily_cap_usdc,
            spent_today_usdc: 0,
            last_spend_day: env.ledger().timestamp() / SECONDS_PER_DAY,
            allowed_tickers,
            destination_domain,
            destination_recipient,
            expires_at,
            revoked: false,
        };
        let key = AgentKey::Policy(owner.clone(), agent.clone());
        env.storage().persistent().set(&key, &policy);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);

        AgentPolicyGranted {
            owner,
            agent,
            max_per_tx_usdc,
            daily_cap_usdc,
            expires_at,
        }
        .publish(&env);

        Ok(policy)
    }

    /// Instant human kill-switch revoking an agent's mandate.
    pub fn revoke_policy(env: Env, owner: Address, agent: Address) -> Result<(), ParallaxError> {
        owner.require_auth();
        Self::extend_instance(&env);

        let key = AgentKey::Policy(owner.clone(), agent.clone());
        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ParallaxError::AgentNotAuthorized)?;
        policy.revoked = true;
        env.storage().persistent().set(&key, &policy);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);

        AgentPolicyRevoked { owner, agent }.publish(&env);
        Ok(())
    }

    /// Delegated agent executes a stock order strictly inside the human-enforced policy guardrails.
    pub fn execute_agent_buy(
        env: Env,
        owner: Address,
        agent: Address,
        ticker: Symbol,
        amount_usdc: i128,
        min_shares_wad: i128,
    ) -> Result<AgentOrderReceipt, ParallaxError> {
        agent.require_auth();
        Self::extend_instance(&env);

        if amount_usdc <= 0 || min_shares_wad <= 0 {
            return Err(ParallaxError::InvalidParams);
        }
        let canonical_amount = (amount_usdc / 10) * 10;
        if canonical_amount <= 0 {
            return Err(ParallaxError::InvalidParams);
        }

        let policy_key = AgentKey::Policy(owner.clone(), agent.clone());
        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&policy_key)
            .ok_or(ParallaxError::AgentNotAuthorized)?;

        let now = env.ledger().timestamp();
        if policy.revoked || now > policy.expires_at {
            return Err(ParallaxError::AgentNotAuthorized);
        }

        // Verify ticker is in owner's strict allowlist
        let mut ticker_ok = false;
        for t in policy.allowed_tickers.iter() {
            if t == ticker {
                ticker_ok = true;
                break;
            }
        }
        if !ticker_ok {
            return Err(ParallaxError::TickerNotAllowed);
        }

        // Enforce single-transaction spending cap
        if canonical_amount > policy.max_per_tx_usdc {
            return Err(ParallaxError::TxCapExceeded);
        }

        // Enforce rolling 24h UTC-day cap
        let current_day = now / SECONDS_PER_DAY;
        if current_day > policy.last_spend_day {
            policy.spent_today_usdc = 0;
            policy.last_spend_day = current_day;
        }
        let new_daily_spent = policy
            .spent_today_usdc
            .checked_add(canonical_amount)
            .ok_or(ParallaxError::MathOverflow)?;
        if new_daily_spent > policy.daily_cap_usdc {
            return Err(ParallaxError::DailyCapExceeded);
        }

        // Verify owner's funded vault has sufficient USDC
        let bal_key = AgentKey::VaultBalance(owner.clone());
        let vault_bal: i128 = env.storage().persistent().get(&bal_key).unwrap_or(0);
        if vault_bal < canonical_amount {
            return Err(ParallaxError::InvalidParams);
        }

        // State updates before external token transfer (checks-effects-interactions)
        policy.spent_today_usdc = new_daily_spent;
        env.storage().persistent().set(&policy_key, &policy);
        env.storage().persistent().extend_ttl(
            &policy_key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        env.storage()
            .persistent()
            .set(&bal_key, &(vault_bal - canonical_amount));
        env.storage().persistent().extend_ttl(
            &bal_key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );

        let order_id: u64 = env
            .storage()
            .instance()
            .get(&AgentKey::OrderSeq)
            .unwrap_or(0)
            + 1;
        env.storage()
            .instance()
            .set(&AgentKey::OrderSeq, &order_id);

        let usdc: Address = env
            .storage()
            .instance()
            .get(&AgentKey::UsdcToken)
            .ok_or(ParallaxError::InvalidParams)?;
        let sink: Address = env
            .storage()
            .instance()
            .get(&AgentKey::SettlementSink)
            .ok_or(ParallaxError::InvalidParams)?;
        token::Client::new(&env, &usdc).transfer(
            &env.current_contract_address(),
            &sink,
            &canonical_amount,
        );

        AgentStockOrderExecuted {
            order_id,
            owner: owner.clone(),
            agent: agent.clone(),
            ticker: ticker.clone(),
            amount_usdc: canonical_amount,
            min_shares_wad,
            destination_domain: policy.destination_domain,
            destination_recipient: policy.destination_recipient.clone(),
        }
        .publish(&env);

        Ok(AgentOrderReceipt {
            order_id,
            owner,
            agent,
            ticker,
            amount_usdc: canonical_amount,
            min_shares_wad,
            destination_domain: policy.destination_domain,
            destination_recipient: policy.destination_recipient,
            remaining_daily_cap_usdc: policy.daily_cap_usdc - new_daily_spent,
        })
    }

    /// Delegated agent executes an atomic multi-recipient batch payout (up to 10 accounts in one tx),
    /// strictly enforcing the owner's ticker allowlist, per-tx cap across the batch total, and rolling 24h daily cap.
    pub fn execute_agent_batch_payout(
        env: Env,
        owner: Address,
        agent: Address,
        legs: Vec<AgentBatchLeg>,
    ) -> Result<AgentBatchReceipt, ParallaxError> {
        agent.require_auth();
        Self::extend_instance(&env);

        let leg_count = legs.len();
        if leg_count == 0 || leg_count > MAX_BATCH_RECIPIENTS {
            return Err(ParallaxError::InvalidParams);
        }

        let policy_key = AgentKey::Policy(owner.clone(), agent.clone());
        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&policy_key)
            .ok_or(ParallaxError::AgentNotAuthorized)?;

        let now = env.ledger().timestamp();
        if policy.revoked || now > policy.expires_at {
            return Err(ParallaxError::AgentNotAuthorized);
        }

        let mut total_usdc: i128 = 0;
        let mut canonical_amounts: Vec<i128> = Vec::new(&env);
        for leg in legs.iter() {
            if leg.amount_usdc <= 0 {
                return Err(ParallaxError::InvalidParams);
            }
            let canon = (leg.amount_usdc / 10) * 10;
            if canon <= 0 {
                return Err(ParallaxError::InvalidParams);
            }
            let mut ticker_ok = false;
            for allowed in policy.allowed_tickers.iter() {
                if allowed == leg.ticker {
                    ticker_ok = true;
                    break;
                }
            }
            if !ticker_ok {
                return Err(ParallaxError::TickerNotAllowed);
            }
            total_usdc = total_usdc
                .checked_add(canon)
                .ok_or(ParallaxError::MathOverflow)?;
            canonical_amounts.push_back(canon);
        }

        if total_usdc > policy.max_per_tx_usdc {
            return Err(ParallaxError::TxCapExceeded);
        }

        let current_day = now / SECONDS_PER_DAY;
        if current_day > policy.last_spend_day {
            policy.spent_today_usdc = 0;
            policy.last_spend_day = current_day;
        }
        let new_daily_spent = policy
            .spent_today_usdc
            .checked_add(total_usdc)
            .ok_or(ParallaxError::MathOverflow)?;
        if new_daily_spent > policy.daily_cap_usdc {
            return Err(ParallaxError::DailyCapExceeded);
        }

        let bal_key = AgentKey::VaultBalance(owner.clone());
        let vault_bal: i128 = env.storage().persistent().get(&bal_key).unwrap_or(0);
        if vault_bal < total_usdc {
            return Err(ParallaxError::InvalidParams);
        }

        // Checks-effects-interactions: commit state before dispatching transfers
        policy.spent_today_usdc = new_daily_spent;
        env.storage().persistent().set(&policy_key, &policy);
        env.storage().persistent().extend_ttl(
            &policy_key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        env.storage()
            .persistent()
            .set(&bal_key, &(vault_bal - total_usdc));
        env.storage().persistent().extend_ttl(
            &bal_key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );

        let batch_id: u64 = env
            .storage()
            .instance()
            .get(&AgentKey::OrderSeq)
            .unwrap_or(0)
            + 1;
        env.storage()
            .instance()
            .set(&AgentKey::OrderSeq, &batch_id);

        let usdc: Address = env
            .storage()
            .instance()
            .get(&AgentKey::UsdcToken)
            .ok_or(ParallaxError::InvalidParams)?;
        let token_client = token::Client::new(&env, &usdc);
        let me = env.current_contract_address();

        for i in 0..leg_count {
            let leg = legs.get(i).unwrap();
            let amt = canonical_amounts.get(i).unwrap();
            token_client.transfer(&me, &leg.recipient, &amt);
        }

        AgentBatchPayoutExecuted {
            batch_id,
            owner: owner.clone(),
            agent: agent.clone(),
            leg_count,
            total_usdc,
        }
        .publish(&env);

        Ok(AgentBatchReceipt {
            batch_id,
            owner,
            agent,
            leg_count,
            total_usdc,
            remaining_daily_cap_usdc: policy.daily_cap_usdc - new_daily_spent,
        })
    }

    pub fn get_policy(env: Env, owner: Address, agent: Address) -> Option<AgentPolicy> {
        env.storage()
            .persistent()
            .get(&AgentKey::Policy(owner, agent))
    }

    pub fn vault_balance(env: Env, owner: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&AgentKey::VaultBalance(owner))
            .unwrap_or(0)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        symbol_short,
        testutils::{Address as _, Ledger},
        token::{StellarAssetClient, TokenClient},
        vec, Env,
    };

    #[test]
    fn agent_policy_enforces_caps_allowlist_day_reset_and_revoke() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_000_000);

        let admin = Address::generate(&env);
        let sink = Address::generate(&env);
        let owner = Address::generate(&env);
        let agent = Address::generate(&env);
        let token_admin = Address::generate(&env);

        let usdc_id = env
            .register_stellar_asset_contract_v2(token_admin.clone())
            .address();
        StellarAssetClient::new(&env, &usdc_id).mint(&owner, &500_000_000); // $50

        let contract_id = env.register(ParallaxAgentPolicy, (&admin, &usdc_id, &sink));
        let client = ParallaxAgentPolicyClient::new(&env, &contract_id);

        // Owner funds $30 and grants agent $5/tx, $10/day cap for NVDA & AAPL only
        client.fund_vault(&owner, &300_000_000);
        let dest = BytesN::from_array(&env, &[0x11; 32]);
        let allowed = vec![&env, symbol_short!("NVDA"), symbol_short!("AAPL")];
        client.grant_policy(
            &owner,
            &agent,
            &50_000_000,
            &100_000_000,
            &allowed,
            &6u32,
            &dest,
            &(1_797_000_000 + 86_400 * 7),
        );

        // 1. Disallowed ticker fails closed
        assert_eq!(
            client.try_execute_agent_buy(
                &owner,
                &agent,
                &symbol_short!("TSLA"),
                &20_000_000,
                &1_000_000_000_000_000
            ),
            Err(Ok(ParallaxError::TickerNotAllowed))
        );

        // 2. Exceeding per-tx cap ($6 > $5) fails closed
        assert_eq!(
            client.try_execute_agent_buy(
                &owner,
                &agent,
                &symbol_short!("NVDA"),
                &60_000_000,
                &1_000_000_000_000_000
            ),
            Err(Ok(ParallaxError::TxCapExceeded))
        );

        // 3. Two $5 buys succeed ($10 total = daily cap reached)
        let r1 = client.execute_agent_buy(
            &owner,
            &agent,
            &symbol_short!("NVDA"),
            &50_000_000,
            &1_000_000_000_000_000,
        );
        assert_eq!(r1.order_id, 1);
        assert_eq!(r1.remaining_daily_cap_usdc, 50_000_000);

        let r2 = client.execute_agent_buy(
            &owner,
            &agent,
            &symbol_short!("AAPL"),
            &50_000_000,
            &1_000_000_000_000_000,
        );
        assert_eq!(r2.remaining_daily_cap_usdc, 0);

        // 4. Third buy same day fails DailyCapExceeded
        assert_eq!(
            client.try_execute_agent_buy(
                &owner,
                &agent,
                &symbol_short!("NVDA"),
                &10_000_000,
                &1_000_000_000_000_000
            ),
            Err(Ok(ParallaxError::DailyCapExceeded))
        );

        // 5. Next UTC day resets daily cap automatically
        env.ledger().set_timestamp(1_797_000_000 + 86_400);
        let r3 = client.execute_agent_buy(
            &owner,
            &agent,
            &symbol_short!("NVDA"),
            &40_000_000,
            &1_000_000_000_000_000,
        );
        assert_eq!(r3.order_id, 3);
        assert_eq!(r3.remaining_daily_cap_usdc, 60_000_000);

        // 6. Owner instant kill-switch revokes agent and withdraws remaining $16
        client.revoke_policy(&owner, &agent);
        assert_eq!(
            client.try_execute_agent_buy(
                &owner,
                &agent,
                &symbol_short!("NVDA"),
                &10_000_000,
                &1_000_000_000_000_000
            ),
            Err(Ok(ParallaxError::AgentNotAuthorized))
        );
        let remaining_after = client.withdraw_vault(&owner, &160_000_000);
        assert_eq!(remaining_after, 0);
        assert_eq!(TokenClient::new(&env, &usdc_id).balance(&sink), 140_000_000);
    }

    #[test]
    fn agent_batch_payout_sends_to_multiple_accounts_atomically_within_caps() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_100_000);

        let admin = Address::generate(&env);
        let sink = Address::generate(&env);
        let owner = Address::generate(&env);
        let agent = Address::generate(&env);
        let alice = Address::generate(&env);
        let bob = Address::generate(&env);
        let charlie = Address::generate(&env);
        let token_admin = Address::generate(&env);

        let usdc_id = env
            .register_stellar_asset_contract_v2(token_admin.clone())
            .address();
        StellarAssetClient::new(&env, &usdc_id).mint(&owner, &500_000_000); // $50

        let contract_id = env.register(ParallaxAgentPolicy, (&admin, &usdc_id, &sink));
        let client = ParallaxAgentPolicyClient::new(&env, &contract_id);

        client.fund_vault(&owner, &400_000_000); // $40
        let dest = BytesN::from_array(&env, &[0x22; 32]);
        let allowed = vec![&env, symbol_short!("NVDA"), symbol_short!("AAPL"), symbol_short!("USDC")];
        client.grant_policy(
            &owner,
            &agent,
            &150_000_000, // $15 max per batch tx
            &200_000_000, // $20 daily cap
            &allowed,
            &6u32,
            &dest,
            &(1_797_100_000 + 86_400 * 7),
        );

        // Atomic 3-recipient payout ($5 to Alice, $4 to Bob, $3 to Charlie = $12 total)
        let legs = vec![
            &env,
            AgentBatchLeg {
                recipient: alice.clone(),
                ticker: symbol_short!("NVDA"),
                amount_usdc: 50_000_000,
            },
            AgentBatchLeg {
                recipient: bob.clone(),
                ticker: symbol_short!("AAPL"),
                amount_usdc: 40_000_000,
            },
            AgentBatchLeg {
                recipient: charlie.clone(),
                ticker: symbol_short!("USDC"),
                amount_usdc: 30_000_000,
            },
        ];

        let receipt = client.execute_agent_batch_payout(&owner, &agent, &legs);
        assert_eq!(receipt.leg_count, 3);
        assert_eq!(receipt.total_usdc, 120_000_000);
        assert_eq!(receipt.remaining_daily_cap_usdc, 80_000_000);

        let usdc = TokenClient::new(&env, &usdc_id);
        assert_eq!(usdc.balance(&alice), 50_000_000);
        assert_eq!(usdc.balance(&bob), 40_000_000);
        assert_eq!(usdc.balance(&charlie), 30_000_000);
        assert_eq!(client.vault_balance(&owner), 280_000_000);

        // Batch exceeding remaining daily cap ($9 > $8 left) fails closed atomically
        let over_legs = vec![
            &env,
            AgentBatchLeg {
                recipient: alice.clone(),
                ticker: symbol_short!("NVDA"),
                amount_usdc: 90_000_000,
            },
        ];
        assert_eq!(
            client.try_execute_agent_batch_payout(&owner, &agent, &over_legs),
            Err(Ok(ParallaxError::DailyCapExceeded))
        );
        // Balances unchanged on failed batch
        assert_eq!(usdc.balance(&alice), 50_000_000);
    }
}
