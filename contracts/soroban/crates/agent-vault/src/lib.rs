#![no_std]
//! ParallaxAgentVault: owners deposit USDC and let an AI agent, or an auto-invest plan,
//! buy stocks for them through the live `ParallaxCctpEntry::buy_stock_cross_chain_v2`.
//!
//! - Every order is bounded by the owner's signed rules (mandate or plan) and by
//!   contract-wide launch limits set by the admin.
//! - The vault is the buyer: it authorizes exactly the fee transfer, the burn allowance
//!   and the burn of each order, for that order's amounts and nothing else.
//! - The delivery wallet comes from the owner's rules; agents and keepers cannot change it.
//! - Owners can always withdraw their unspent balance, also while the vault is paused.

use parallax_types::{
    INSTANCE_TTL_EXTEND_TO, INSTANCE_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO,
    PERSISTENT_TTL_THRESHOLD,
};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token, vec,
    Address, Bytes, BytesN, Env, IntoVal, Map, Symbol, Vec,
};

#[cfg(test)]
mod test;

const SECONDS_PER_DAY: u64 = 86_400;
const WAD: i128 = 1_000_000_000_000_000_000;
const STROOPS_PER_CANONICAL: i128 = 10;
const MAX_TICKERS: u32 = 20;
const MAX_ORDERS_PER_DAY: u32 = 100;
const MAX_PENDING: u32 = 10;
const MAX_PLANS: u32 = 10;
const PENDING_TTL_SECS: u64 = SECONDS_PER_DAY;
const MIN_PLAN_INTERVAL_SECS: u64 = SECONDS_PER_DAY;
const MAX_FINALITY_THRESHOLD: u32 = 2_000;
/// Burn allowance lifetime; ParallaxCctpEntry accepts at most 60 ledgers.
const APPROVAL_LEDGERS: u32 = 50;
const REQUEST_DEADLINE_SECS: u64 = 300;

/// Circle's forwarding hook marker, as used by ParallaxCctpEntry.
const FORWARD_HOOK: [u8; 32] = [
    0x63, 0x63, 0x74, 0x70, 0x2d, 0x66, 0x6f, 0x72, 0x77, 0x61, 0x72, 0x64, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

// ---------------------------------------------------------------------------
// ParallaxCctpEntry interface (mirrors the live contract's types field for field)
// ---------------------------------------------------------------------------

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum CrossChainRouteMode {
    DirectBase = 0,
    DirectSolana = 1,
    BaseToBscIntent = 2,
    DirectArbitrum = 3,
    DirectXLayer = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DomainCfg {
    pub domain: u32,
    pub evm_style: bool,
    pub forward: bool,
    pub max_forward_fee: i128,
    pub enabled: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BridgeQuote {
    pub amount: i128,
    pub fee: i128,
    pub forward_fee: i128,
    pub wrapper_take: i128,
    pub net_burned: i128,
    pub remainder: i128,
    pub forwarded: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CrossChainStockRequestV2 {
    pub user: Address,
    pub amount: i128,
    pub destination_domain: u32,
    pub route_mode: CrossChainRouteMode,
    pub mint_recipient: BytesN<32>,
    pub delivery_recipient: BytesN<32>,
    pub ticker: Symbol,
    pub min_shares_wad: i128,
    pub max_fee: i128,
    pub min_finality_threshold: u32,
    pub approval_expiration_ledger: u32,
    pub max_wrapper_fee: i128,
    pub deadline: u64,
}

#[contractclient(name = "EntryClient")]
pub trait PurchaseEntry {
    fn quote(env: Env, amount: i128, destination_domain: u32, forward_fee: i128) -> BridgeQuote;
    fn domain_cfg(env: Env, domain: u32) -> Option<DomainCfg>;
    fn buy_stock_cross_chain_v2(env: Env, req: CrossChainStockRequestV2) -> BytesN<32>;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    Paused = 1,
    InvalidParams = 2,
    InsufficientBalance = 3,
    MandateNotFound = 4,
    MandateInactive = 5,
    TickerNotAllowed = 6,
    OrderCapExceeded = 7,
    DailyCapExceeded = 8,
    OrderCountExceeded = 9,
    LaunchOrderLimit = 10,
    LaunchDailyLimit = 11,
    PendingNotFound = 12,
    PendingExpired = 13,
    TooManyPending = 14,
    PlanNotFound = 15,
    PlanNotDue = 16,
    PlanEnded = 17,
    PlanPaused = 18,
    TooManyPlans = 19,
    DomainNotAllowed = 20,
    FeeAboveLimit = 21,
    EntryRejected = 22,
    MathOverflow = 23,
    InvariantViolated = 24,
}

/// Where and how a purchase is delivered. Signed by the owner; never chosen by an agent or keeper.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteCfg {
    pub destination_domain: u32,
    pub route_mode: CrossChainRouteMode,
    /// ParallaxCctpReceiver (or Solana settler) that receives the minted USDC.
    pub mint_recipient: BytesN<32>,
    /// The owner's wallet on the destination network that receives the stock.
    pub delivery_recipient: BytesN<32>,
    /// Highest Circle forwarding fee the owner accepts per order, 7-decimal USDC. Circle
    /// charges the whole fee it is given, and its price changes, so each order passes the
    /// current fee, which must not exceed this ceiling.
    pub max_forward_fee: i128,
    pub min_finality_threshold: u32,
    /// Highest total fee the owner accepts per order, 7-decimal USDC.
    pub max_fee_usdc: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateTerms {
    pub max_order_usdc: i128,
    pub daily_cap_usdc: i128,
    pub max_orders_per_day: u32,
    /// Orders above this amount wait for the owner's approval.
    pub approval_above_usdc: i128,
    /// Allowed tickers, each with the highest price per share (7-decimal USDC) the owner accepts.
    pub price_limits: Map<Symbol, i128>,
    pub route: RouteCfg,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mandate {
    pub terms: MandateTerms,
    pub revoked: bool,
    pub day: u64,
    pub spent_today_usdc: i128,
    pub orders_today: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingOrder {
    pub order_id: u64,
    pub agent: Address,
    pub ticker: Symbol,
    pub amount_usdc: i128,
    pub min_shares_wad: i128,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanTerms {
    pub ticker: Symbol,
    pub amount_usdc: i128,
    pub max_price_usdc: i128,
    pub interval_secs: u64,
    pub first_run_at: u64,
    pub end_at: u64,
    pub route: RouteCfg,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Plan {
    pub plan_id: u64,
    pub terms: PlanTerms,
    pub next_run_at: u64,
    pub paused: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum OrderSource {
    Agent(Address),
    Plan(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OrderReceipt {
    pub order_id: u64,
    pub owner: Address,
    pub source: OrderSource,
    pub ticker: Symbol,
    /// USDC that left the owner's balance (fee + amount burned).
    pub spent_usdc: i128,
    pub min_shares_wad: i128,
    pub destination_domain: u32,
    pub delivery_recipient: BytesN<32>,
    pub transfer_id: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
#[allow(clippy::large_enum_variant)] // contract return value; no heap in no_std
pub enum OrderOutcome {
    Executed(OrderReceipt),
    Pending(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfig {
    pub admin: Address,
    pub usdc: Address,
    pub entry: Address,
    pub messenger: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LaunchLimits {
    pub max_order_usdc: i128,
    pub max_daily_per_owner_usdc: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
struct DaySpend {
    day: u64,
    spent: i128,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Config,
    Limits,
    Paused,
    OrderSeq,
    PlanSeq,
    Balance(Address),
    OwnerDay(Address),
    Mandate(Address, Address),
    Pending(Address),
    PlanIds(Address),
    Plan(Address, u64),
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deposited {
    #[topic]
    pub owner: Address,
    pub amount: i128,
    pub balance: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    #[topic]
    pub owner: Address,
    pub amount: i128,
    pub balance: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateGranted {
    #[topic]
    pub owner: Address,
    #[topic]
    pub agent: Address,
    pub max_order_usdc: i128,
    pub daily_cap_usdc: i128,
    pub approval_above_usdc: i128,
    pub expires_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateRevoked {
    #[topic]
    pub owner: Address,
    #[topic]
    pub agent: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OrderExecuted {
    #[topic]
    pub order_id: u64,
    #[topic]
    pub owner: Address,
    pub source: OrderSource,
    pub ticker: Symbol,
    pub spent_usdc: i128,
    pub min_shares_wad: i128,
    pub transfer_id: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OrderPending {
    #[topic]
    pub order_id: u64,
    #[topic]
    pub owner: Address,
    pub agent: Address,
    pub ticker: Symbol,
    pub amount_usdc: i128,
    pub expires_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingRejected {
    #[topic]
    pub order_id: u64,
    #[topic]
    pub owner: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanCreated {
    #[topic]
    pub plan_id: u64,
    #[topic]
    pub owner: Address,
    pub ticker: Symbol,
    pub amount_usdc: i128,
    pub interval_secs: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanChanged {
    #[topic]
    pub plan_id: u64,
    #[topic]
    pub owner: Address,
    pub paused: bool,
    pub cancelled: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LimitsChanged {
    pub max_order_usdc: i128,
    pub max_daily_per_owner_usdc: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PausedChanged {
    pub paused: bool,
}

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

#[contract]
pub struct ParallaxAgentVault;

impl ParallaxAgentVault {
    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    fn put<V: IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, val: &V) {
        env.storage().persistent().set(key, val);
        env.storage().persistent().extend_ttl(
            key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
    }

    fn config(env: &Env) -> VaultConfig {
        env.storage().instance().get(&Key::Config).unwrap()
    }

    fn require_admin(env: &Env) -> VaultConfig {
        let cfg = Self::config(env);
        cfg.admin.require_auth();
        Self::bump_instance(env);
        cfg
    }

    fn ensure_not_paused(env: &Env) -> Result<(), VaultError> {
        if env.storage().instance().get(&Key::Paused).unwrap_or(false) {
            return Err(VaultError::Paused);
        }
        Ok(())
    }

    fn today(env: &Env) -> u64 {
        env.ledger().timestamp() / SECONDS_PER_DAY
    }

    fn next_seq(env: &Env, key: &Key) -> u64 {
        let id: u64 = env.storage().instance().get(key).unwrap_or(0) + 1;
        env.storage().instance().set(key, &id);
        id
    }

    fn balance_of(env: &Env, owner: &Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Balance(owner.clone()))
            .unwrap_or(0)
    }

    fn entry_domain(env: &Env, cfg: &VaultConfig, domain: u32) -> Result<DomainCfg, VaultError> {
        match EntryClient::new(env, &cfg.entry).try_domain_cfg(&domain) {
            Ok(Ok(Some(d))) if d.enabled => Ok(d),
            _ => Err(VaultError::DomainNotAllowed),
        }
    }

    fn validate_route(env: &Env, route: &RouteCfg) -> Result<(), VaultError> {
        let zero = BytesN::from_array(env, &[0u8; 32]);
        if route.mint_recipient == zero
            || route.delivery_recipient == zero
            || route.max_forward_fee < 0
            || route.max_fee_usdc <= 0
            || route.min_finality_threshold > MAX_FINALITY_THRESHOLD
        {
            return Err(VaultError::InvalidParams);
        }
        let domain = Self::entry_domain(env, &Self::config(env), route.destination_domain)?;
        // Mirror the entry's own checks so a bad route fails when the mandate or plan
        // is created, not later when an agent or keeper tries to buy.
        if domain.evm_style
            && (!Self::evm_padded(&route.mint_recipient)
                || !Self::evm_padded(&route.delivery_recipient))
        {
            return Err(VaultError::InvalidParams);
        }
        if domain.forward
            && (route.max_forward_fee == 0 || route.max_forward_fee > domain.max_forward_fee)
        {
            return Err(VaultError::InvalidParams);
        }
        Ok(())
    }

    /// A 20-byte EVM address in a 32-byte field: the first 12 bytes must be zero.
    fn evm_padded(recipient: &BytesN<32>) -> bool {
        recipient.to_array()[0..12].iter().all(|&b| b == 0)
    }

    fn load_mandate(env: &Env, owner: &Address, agent: &Address) -> Result<Mandate, VaultError> {
        let m: Mandate = env
            .storage()
            .persistent()
            .get(&Key::Mandate(owner.clone(), agent.clone()))
            .ok_or(VaultError::MandateNotFound)?;
        if m.revoked || env.ledger().timestamp() > m.terms.expires_at {
            return Err(VaultError::MandateInactive);
        }
        Ok(m)
    }

    fn roll_day(env: &Env, m: &mut Mandate) {
        let today = Self::today(env);
        if m.day != today {
            m.day = today;
            m.spent_today_usdc = 0;
            m.orders_today = 0;
        }
    }

    fn charge_daily_cap(m: &mut Mandate, amount: i128) -> Result<(), VaultError> {
        let next = m
            .spent_today_usdc
            .checked_add(amount)
            .ok_or(VaultError::MathOverflow)?;
        if next > m.terms.daily_cap_usdc {
            return Err(VaultError::DailyCapExceeded);
        }
        m.spent_today_usdc = next;
        Ok(())
    }

    /// Buys `ticker` for `owner` through ParallaxCctpEntry, paying from the owner's balance.
    /// All of the owner's own rules must already have been checked and recorded by the caller.
    #[allow(clippy::too_many_arguments)]
    fn purchase(
        env: &Env,
        owner: &Address,
        source: OrderSource,
        order_id: u64,
        ticker: &Symbol,
        amount: i128,
        caller_min_shares: i128,
        max_price: i128,
        route: &RouteCfg,
        forward_fee: i128,
    ) -> Result<OrderReceipt, VaultError> {
        Self::ensure_not_paused(env)?;
        if amount <= 0 || max_price <= 0 || caller_min_shares < 0 {
            return Err(VaultError::InvalidParams);
        }
        let cfg = Self::config(env);

        // Contract-wide launch limits.
        let limits: LaunchLimits = env.storage().instance().get(&Key::Limits).unwrap();
        if amount > limits.max_order_usdc {
            return Err(VaultError::LaunchOrderLimit);
        }
        let day_key = Key::OwnerDay(owner.clone());
        let today = Self::today(env);
        let mut ds: DaySpend = env
            .storage()
            .persistent()
            .get(&day_key)
            .unwrap_or(DaySpend {
                day: today,
                spent: 0,
            });
        if ds.day != today {
            ds = DaySpend {
                day: today,
                spent: 0,
            };
        }
        ds.spent = ds
            .spent
            .checked_add(amount)
            .ok_or(VaultError::MathOverflow)?;
        if ds.spent > limits.max_daily_per_owner_usdc {
            return Err(VaultError::LaunchDailyLimit);
        }

        let balance = Self::balance_of(env, owner);
        if balance < amount {
            return Err(VaultError::InsufficientBalance);
        }

        // Same fee arithmetic as ParallaxCctpEntry::buy_stock_cross_chain_v2.
        let domain = Self::entry_domain(env, &cfg, route.destination_domain)?;
        // The caller passes Circle's current forwarding fee; the owner's ceiling bounds it.
        let forward_fee = if domain.forward {
            if forward_fee <= 0 {
                return Err(VaultError::InvalidParams);
            }
            if forward_fee > route.max_forward_fee {
                return Err(VaultError::FeeAboveLimit);
            }
            forward_fee
        } else {
            0
        };
        let q = match EntryClient::new(env, &cfg.entry).try_quote(
            &amount,
            &route.destination_domain,
            &forward_fee,
        ) {
            Ok(Ok(q)) => q,
            _ => return Err(VaultError::EntryRejected),
        };
        if q.fee > route.max_fee_usdc {
            return Err(VaultError::FeeAboveLimit);
        }
        let after_fee = amount
            .checked_sub(q.wrapper_take)
            .ok_or(VaultError::MathOverflow)?;
        let net_burned = (after_fee / STROOPS_PER_CANONICAL) * STROOPS_PER_CANONICAL;
        if net_burned < STROOPS_PER_CANONICAL {
            return Err(VaultError::InvalidParams);
        }
        let spent = q.wrapper_take + net_burned;

        // Price guard: never accept fewer shares than the owner's highest price allows.
        let floor_shares = net_burned
            .checked_mul(WAD)
            .ok_or(VaultError::MathOverflow)?
            / max_price;
        let min_shares = caller_min_shares.max(floor_shares).max(1);

        // Effects before the external call.
        Self::put(env, &Key::Balance(owner.clone()), &(balance - spent));
        Self::put(env, &day_key, &ds);

        // Authorize exactly this order's inner steps, taken in the vault's name by the entry.
        let me = env.current_contract_address();
        let approval_ledger = env.ledger().sequence() + APPROVAL_LEDGERS;
        let zero_caller = BytesN::from_array(env, &[0u8; 32]);
        let mut auths: Vec<InvokerContractAuthEntry> = vec![env];
        if q.wrapper_take > 0 {
            auths.push_back(InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: cfg.usdc.clone(),
                    fn_name: Symbol::new(env, "transfer"),
                    args: (me.clone(), cfg.entry.clone(), q.wrapper_take).into_val(env),
                },
                sub_invocations: vec![env],
            }));
        }
        auths.push_back(InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: cfg.usdc.clone(),
                fn_name: Symbol::new(env, "approve"),
                args: (
                    me.clone(),
                    cfg.messenger.clone(),
                    net_burned,
                    approval_ledger,
                )
                    .into_val(env),
            },
            sub_invocations: vec![env],
        }));
        let burn = if domain.forward {
            ContractContext {
                contract: cfg.messenger.clone(),
                fn_name: Symbol::new(env, "deposit_for_burn_with_hook"),
                args: (
                    me.clone(),
                    net_burned,
                    route.destination_domain,
                    route.mint_recipient.clone(),
                    cfg.usdc.clone(),
                    zero_caller,
                    q.forward_fee,
                    route.min_finality_threshold,
                    Bytes::from_array(env, &FORWARD_HOOK),
                )
                    .into_val(env),
            }
        } else {
            ContractContext {
                contract: cfg.messenger.clone(),
                fn_name: Symbol::new(env, "deposit_for_burn"),
                args: (
                    me.clone(),
                    net_burned,
                    route.destination_domain,
                    route.mint_recipient.clone(),
                    cfg.usdc.clone(),
                    zero_caller,
                    0i128,
                    route.min_finality_threshold,
                )
                    .into_val(env),
            }
        };
        auths.push_back(InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: burn,
            sub_invocations: vec![env],
        }));
        let usdc = token::Client::new(env, &cfg.usdc);
        let before = usdc.balance(&me);
        // Applies to the very next call only, which must be the purchase.
        env.authorize_as_current_contract(auths);
        let transfer_id = match EntryClient::new(env, &cfg.entry).try_buy_stock_cross_chain_v2(
            &CrossChainStockRequestV2 {
                user: me.clone(),
                amount,
                destination_domain: route.destination_domain,
                route_mode: route.route_mode,
                mint_recipient: route.mint_recipient.clone(),
                delivery_recipient: route.delivery_recipient.clone(),
                ticker: ticker.clone(),
                min_shares_wad: min_shares,
                max_fee: forward_fee,
                min_finality_threshold: route.min_finality_threshold,
                approval_expiration_ledger: approval_ledger,
                max_wrapper_fee: route.max_fee_usdc,
                deadline: env.ledger().timestamp() + REQUEST_DEADLINE_SECS,
            },
        ) {
            Ok(Ok(id)) => id,
            _ => return Err(VaultError::EntryRejected),
        };
        if before - usdc.balance(&me) != spent {
            return Err(VaultError::InvariantViolated);
        }

        OrderExecuted {
            order_id,
            owner: owner.clone(),
            source: source.clone(),
            ticker: ticker.clone(),
            spent_usdc: spent,
            min_shares_wad: min_shares,
            transfer_id: transfer_id.clone(),
        }
        .publish(env);

        Ok(OrderReceipt {
            order_id,
            owner: owner.clone(),
            source,
            ticker: ticker.clone(),
            spent_usdc: spent,
            min_shares_wad: min_shares,
            destination_domain: route.destination_domain,
            delivery_recipient: route.delivery_recipient.clone(),
            transfer_id,
        })
    }

    fn pending_of(env: &Env, owner: &Address) -> Vec<PendingOrder> {
        env.storage()
            .persistent()
            .get(&Key::Pending(owner.clone()))
            .unwrap_or(Vec::new(env))
    }

    fn take_pending(env: &Env, owner: &Address, order_id: u64) -> Result<PendingOrder, VaultError> {
        let list = Self::pending_of(env, owner);
        let mut kept = Vec::new(env);
        let mut found = None;
        for p in list.iter() {
            if p.order_id == order_id {
                found = Some(p);
            } else {
                kept.push_back(p);
            }
        }
        let p = found.ok_or(VaultError::PendingNotFound)?;
        Self::put(env, &Key::Pending(owner.clone()), &kept);
        Ok(p)
    }

    fn load_plan(env: &Env, owner: &Address, plan_id: u64) -> Result<Plan, VaultError> {
        env.storage()
            .persistent()
            .get(&Key::Plan(owner.clone(), plan_id))
            .ok_or(VaultError::PlanNotFound)
    }
}

#[contractimpl]
impl ParallaxAgentVault {
    pub fn __constructor(
        env: Env,
        admin: Address,
        usdc: Address,
        entry: Address,
        messenger: Address,
        max_order_usdc: i128,
        max_daily_per_owner_usdc: i128,
    ) {
        assert!(
            max_order_usdc > 0 && max_daily_per_owner_usdc >= max_order_usdc,
            "bad launch limits"
        );
        env.storage().instance().set(
            &Key::Config,
            &VaultConfig {
                admin,
                usdc,
                entry,
                messenger,
            },
        );
        env.storage().instance().set(
            &Key::Limits,
            &LaunchLimits {
                max_order_usdc,
                max_daily_per_owner_usdc,
            },
        );
        Self::bump_instance(&env);
    }

    // ----- admin: limits and pause only; the admin can never move owners' funds -----

    pub fn set_launch_limits(
        env: Env,
        max_order_usdc: i128,
        max_daily_per_owner_usdc: i128,
    ) -> Result<(), VaultError> {
        Self::require_admin(&env);
        if max_order_usdc <= 0 || max_daily_per_owner_usdc < max_order_usdc {
            return Err(VaultError::InvalidParams);
        }
        env.storage().instance().set(
            &Key::Limits,
            &LaunchLimits {
                max_order_usdc,
                max_daily_per_owner_usdc,
            },
        );
        LimitsChanged {
            max_order_usdc,
            max_daily_per_owner_usdc,
        }
        .publish(&env);
        Ok(())
    }

    /// Stops new orders. Deposits, withdrawals, revokes and rejections keep working.
    pub fn set_paused(env: Env, paused: bool) {
        Self::require_admin(&env);
        env.storage().instance().set(&Key::Paused, &paused);
        PausedChanged { paused }.publish(&env);
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        let mut cfg = Self::require_admin(&env);
        cfg.admin = new_admin;
        env.storage().instance().set(&Key::Config, &cfg);
    }

    // ----- owner: balance -----

    pub fn deposit(env: Env, owner: Address, amount: i128) -> Result<i128, VaultError> {
        owner.require_auth();
        Self::bump_instance(&env);
        if amount <= 0 {
            return Err(VaultError::InvalidParams);
        }
        let cfg = Self::config(&env);
        token::Client::new(&env, &cfg.usdc).transfer(
            &owner,
            env.current_contract_address(),
            &amount,
        );
        let balance = Self::balance_of(&env, &owner)
            .checked_add(amount)
            .ok_or(VaultError::MathOverflow)?;
        Self::put(&env, &Key::Balance(owner.clone()), &balance);
        Deposited {
            owner,
            amount,
            balance,
        }
        .publish(&env);
        Ok(balance)
    }

    pub fn withdraw(env: Env, owner: Address, amount: i128) -> Result<i128, VaultError> {
        owner.require_auth();
        Self::bump_instance(&env);
        let current = Self::balance_of(&env, &owner);
        if amount <= 0 {
            return Err(VaultError::InvalidParams);
        }
        if amount > current {
            return Err(VaultError::InsufficientBalance);
        }
        let balance = current - amount;
        Self::put(&env, &Key::Balance(owner.clone()), &balance);
        let cfg = Self::config(&env);
        token::Client::new(&env, &cfg.usdc).transfer(
            &env.current_contract_address(),
            &owner,
            &amount,
        );
        Withdrawn {
            owner,
            amount,
            balance,
        }
        .publish(&env);
        Ok(balance)
    }

    // ----- owner: agent mandates -----

    pub fn grant_mandate(
        env: Env,
        owner: Address,
        agent: Address,
        terms: MandateTerms,
    ) -> Result<Mandate, VaultError> {
        owner.require_auth();
        Self::bump_instance(&env);
        let n = terms.price_limits.len();
        if owner == agent
            || terms.max_order_usdc <= 0
            || terms.daily_cap_usdc < terms.max_order_usdc
            || terms.max_orders_per_day == 0
            || terms.max_orders_per_day > MAX_ORDERS_PER_DAY
            || terms.approval_above_usdc < 0
            || n == 0
            || n > MAX_TICKERS
            || terms.expires_at <= env.ledger().timestamp()
        {
            return Err(VaultError::InvalidParams);
        }
        for (_, price) in terms.price_limits.iter() {
            if price <= 0 {
                return Err(VaultError::InvalidParams);
            }
        }
        Self::validate_route(&env, &terms.route)?;

        // Re-granting on the same day keeps today's spending, so it cannot reset the caps.
        let key = Key::Mandate(owner.clone(), agent.clone());
        let today = Self::today(&env);
        let (spent, orders) = match env.storage().persistent().get::<Key, Mandate>(&key) {
            Some(old) if old.day == today => (old.spent_today_usdc, old.orders_today),
            _ => (0, 0),
        };
        let mandate = Mandate {
            terms: terms.clone(),
            revoked: false,
            day: today,
            spent_today_usdc: spent,
            orders_today: orders,
        };
        Self::put(&env, &key, &mandate);
        MandateGranted {
            owner,
            agent,
            max_order_usdc: terms.max_order_usdc,
            daily_cap_usdc: terms.daily_cap_usdc,
            approval_above_usdc: terms.approval_above_usdc,
            expires_at: terms.expires_at,
        }
        .publish(&env);
        Ok(mandate)
    }

    /// Instant off switch for one agent.
    pub fn revoke_mandate(env: Env, owner: Address, agent: Address) -> Result<(), VaultError> {
        owner.require_auth();
        Self::bump_instance(&env);
        let key = Key::Mandate(owner.clone(), agent.clone());
        let mut m: Mandate = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(VaultError::MandateNotFound)?;
        m.revoked = true;
        Self::put(&env, &key, &m);
        MandateRevoked { owner, agent }.publish(&env);
        Ok(())
    }

    // ----- agent -----

    /// The agent asks to buy `amount_usdc` of `ticker` for `owner`. Executes at once, or waits
    /// for the owner's approval when the amount is above the mandate's approval threshold.
    pub fn execute_agent_buy(
        env: Env,
        owner: Address,
        agent: Address,
        ticker: Symbol,
        amount_usdc: i128,
        min_shares_wad: i128,
        forward_fee: i128,
    ) -> Result<OrderOutcome, VaultError> {
        agent.require_auth();
        Self::bump_instance(&env);
        Self::ensure_not_paused(&env)?;
        if amount_usdc <= 0 || min_shares_wad < 0 {
            return Err(VaultError::InvalidParams);
        }
        let mut m = Self::load_mandate(&env, &owner, &agent)?;
        let max_price = m
            .terms
            .price_limits
            .get(ticker.clone())
            .ok_or(VaultError::TickerNotAllowed)?;
        if amount_usdc > m.terms.max_order_usdc {
            return Err(VaultError::OrderCapExceeded);
        }
        Self::roll_day(&env, &mut m);
        if m.orders_today >= m.terms.max_orders_per_day {
            return Err(VaultError::OrderCountExceeded);
        }
        m.orders_today += 1;
        let order_id = Self::next_seq(&env, &Key::OrderSeq);
        let mkey = Key::Mandate(owner.clone(), agent.clone());

        if amount_usdc > m.terms.approval_above_usdc {
            let now = env.ledger().timestamp();
            let mut list = Vec::new(&env);
            for p in Self::pending_of(&env, &owner).iter() {
                if p.expires_at >= now {
                    list.push_back(p);
                }
            }
            if list.len() >= MAX_PENDING {
                return Err(VaultError::TooManyPending);
            }
            let expires_at = now + PENDING_TTL_SECS;
            list.push_back(PendingOrder {
                order_id,
                agent: agent.clone(),
                ticker: ticker.clone(),
                amount_usdc,
                min_shares_wad,
                expires_at,
            });
            Self::put(&env, &Key::Pending(owner.clone()), &list);
            Self::put(&env, &mkey, &m);
            OrderPending {
                order_id,
                owner,
                agent,
                ticker,
                amount_usdc,
                expires_at,
            }
            .publish(&env);
            return Ok(OrderOutcome::Pending(order_id));
        }

        Self::charge_daily_cap(&mut m, amount_usdc)?;
        Self::put(&env, &mkey, &m);
        let route = m.terms.route.clone();
        let receipt = Self::purchase(
            &env,
            &owner,
            OrderSource::Agent(agent),
            order_id,
            &ticker,
            amount_usdc,
            min_shares_wad,
            max_price,
            &route,
            forward_fee,
        )?;
        Ok(OrderOutcome::Executed(receipt))
    }

    // ----- owner: pending approvals -----

    /// Executes a waiting order. The mandate's caps, allowed stocks and price limits still apply.
    pub fn approve_pending(
        env: Env,
        owner: Address,
        order_id: u64,
        forward_fee: i128,
    ) -> Result<OrderReceipt, VaultError> {
        owner.require_auth();
        Self::bump_instance(&env);
        Self::ensure_not_paused(&env)?;
        let p = Self::take_pending(&env, &owner, order_id)?;
        if env.ledger().timestamp() > p.expires_at {
            return Err(VaultError::PendingExpired);
        }
        let mut m = Self::load_mandate(&env, &owner, &p.agent)?;
        let max_price = m
            .terms
            .price_limits
            .get(p.ticker.clone())
            .ok_or(VaultError::TickerNotAllowed)?;
        if p.amount_usdc > m.terms.max_order_usdc {
            return Err(VaultError::OrderCapExceeded);
        }
        Self::roll_day(&env, &mut m);
        Self::charge_daily_cap(&mut m, p.amount_usdc)?;
        Self::put(&env, &Key::Mandate(owner.clone(), p.agent.clone()), &m);
        let route = m.terms.route.clone();
        Self::purchase(
            &env,
            &owner,
            OrderSource::Agent(p.agent),
            order_id,
            &p.ticker,
            p.amount_usdc,
            p.min_shares_wad,
            max_price,
            &route,
            forward_fee,
        )
    }

    pub fn reject_pending(env: Env, owner: Address, order_id: u64) -> Result<(), VaultError> {
        owner.require_auth();
        Self::bump_instance(&env);
        Self::take_pending(&env, &owner, order_id)?;
        PendingRejected { order_id, owner }.publish(&env);
        Ok(())
    }

    // ----- owner: auto-invest plans -----

    pub fn create_plan(env: Env, owner: Address, terms: PlanTerms) -> Result<u64, VaultError> {
        owner.require_auth();
        Self::bump_instance(&env);
        let now = env.ledger().timestamp();
        if terms.amount_usdc <= 0
            || terms.max_price_usdc <= 0
            || terms.interval_secs < MIN_PLAN_INTERVAL_SECS
            || terms.first_run_at < now
            || terms.end_at <= terms.first_run_at
        {
            return Err(VaultError::InvalidParams);
        }
        Self::validate_route(&env, &terms.route)?;
        let ids_key = Key::PlanIds(owner.clone());
        let mut ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&ids_key)
            .unwrap_or(Vec::new(&env));
        if ids.len() >= MAX_PLANS {
            return Err(VaultError::TooManyPlans);
        }
        let plan_id = Self::next_seq(&env, &Key::PlanSeq);
        ids.push_back(plan_id);
        Self::put(&env, &ids_key, &ids);
        let plan = Plan {
            plan_id,
            terms: terms.clone(),
            next_run_at: terms.first_run_at,
            paused: false,
        };
        Self::put(&env, &Key::Plan(owner.clone(), plan_id), &plan);
        PlanCreated {
            plan_id,
            owner,
            ticker: terms.ticker,
            amount_usdc: terms.amount_usdc,
            interval_secs: terms.interval_secs,
        }
        .publish(&env);
        Ok(plan_id)
    }

    pub fn pause_plan(
        env: Env,
        owner: Address,
        plan_id: u64,
        paused: bool,
    ) -> Result<(), VaultError> {
        owner.require_auth();
        Self::bump_instance(&env);
        let mut plan = Self::load_plan(&env, &owner, plan_id)?;
        plan.paused = paused;
        Self::put(&env, &Key::Plan(owner.clone(), plan_id), &plan);
        PlanChanged {
            plan_id,
            owner,
            paused,
            cancelled: false,
        }
        .publish(&env);
        Ok(())
    }

    pub fn cancel_plan(env: Env, owner: Address, plan_id: u64) -> Result<(), VaultError> {
        owner.require_auth();
        Self::bump_instance(&env);
        Self::load_plan(&env, &owner, plan_id)?;
        env.storage()
            .persistent()
            .remove(&Key::Plan(owner.clone(), plan_id));
        let ids_key = Key::PlanIds(owner.clone());
        let mut kept = Vec::new(&env);
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&ids_key)
            .unwrap_or(Vec::new(&env));
        for id in ids.iter() {
            if id != plan_id {
                kept.push_back(id);
            }
        }
        Self::put(&env, &ids_key, &kept);
        PlanChanged {
            plan_id,
            owner,
            paused: true,
            cancelled: true,
        }
        .publish(&env);
        Ok(())
    }

    /// Runs a due plan purchase. Anyone may call it (Parallax's keeper does). The caller
    /// chooses only the forwarding fee, within the plan's ceiling; stock, amount, price limit
    /// and delivery all come from the plan. A fee below Circle's price delays delivery until
    /// the attested transfer is minted by hand; it cannot redirect or lose the USDC.
    pub fn run_plan(
        env: Env,
        owner: Address,
        plan_id: u64,
        forward_fee: i128,
    ) -> Result<OrderReceipt, VaultError> {
        Self::bump_instance(&env);
        Self::ensure_not_paused(&env)?;
        let mut plan = Self::load_plan(&env, &owner, plan_id)?;
        let now = env.ledger().timestamp();
        if plan.paused {
            return Err(VaultError::PlanPaused);
        }
        if now > plan.terms.end_at {
            return Err(VaultError::PlanEnded);
        }
        if now < plan.next_run_at {
            return Err(VaultError::PlanNotDue);
        }
        // One purchase per interval, with no catch-up burst after missed runs.
        let mut next = plan.next_run_at + plan.terms.interval_secs;
        if next <= now {
            next = now + plan.terms.interval_secs;
        }
        plan.next_run_at = next;
        Self::put(&env, &Key::Plan(owner.clone(), plan_id), &plan);
        let order_id = Self::next_seq(&env, &Key::OrderSeq);
        Self::purchase(
            &env,
            &owner,
            OrderSource::Plan(plan_id),
            order_id,
            &plan.terms.ticker,
            plan.terms.amount_usdc,
            0,
            plan.terms.max_price_usdc,
            &plan.terms.route,
            forward_fee,
        )
    }

    // ----- reads -----

    pub fn balance(env: Env, owner: Address) -> i128 {
        Self::balance_of(&env, &owner)
    }

    pub fn get_mandate(env: Env, owner: Address, agent: Address) -> Option<Mandate> {
        env.storage().persistent().get(&Key::Mandate(owner, agent))
    }

    pub fn pending(env: Env, owner: Address) -> Vec<PendingOrder> {
        Self::pending_of(&env, &owner)
    }

    pub fn get_plan(env: Env, owner: Address, plan_id: u64) -> Option<Plan> {
        env.storage().persistent().get(&Key::Plan(owner, plan_id))
    }

    pub fn plans(env: Env, owner: Address) -> Vec<u64> {
        env.storage()
            .persistent()
            .get(&Key::PlanIds(owner))
            .unwrap_or(Vec::new(&env))
    }

    pub fn owner_spent_today(env: Env, owner: Address) -> i128 {
        match env
            .storage()
            .persistent()
            .get::<Key, DaySpend>(&Key::OwnerDay(owner))
        {
            Some(ds) if ds.day == Self::today(&env) => ds.spent,
            _ => 0,
        }
    }

    pub fn launch_limits(env: Env) -> LaunchLimits {
        env.storage().instance().get(&Key::Limits).unwrap()
    }

    pub fn vault_config(env: Env) -> VaultConfig {
        Self::config(&env)
    }

    pub fn is_paused(env: Env) -> bool {
        env.storage().instance().get(&Key::Paused).unwrap_or(false)
    }
}
