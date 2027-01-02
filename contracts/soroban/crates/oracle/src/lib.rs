#![no_std]

use parallax_types::{
    pow10_i128, OracleAsset, OraclePriceData, ParallaxError, Sep40OracleClient,
    INSTANCE_TTL_EXTEND_TO, INSTANCE_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO,
    PERSISTENT_TTL_THRESHOLD,
};
use soroban_sdk::{
    contract, contractclient, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    Vec, I256,
};

const MAX_GUARD_FEEDS: u32 = 5;

/// Live Chainlink Stellar Mainnet Data Feeds shared proxy ABI
/// (`CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChainlinkRound {
    pub answer: I256,
    pub round_id: u64,
    pub timestamp: u64,
}

#[contractclient(name = "ChainlinkProxyClient")]
pub trait ChainlinkProxyTrait {
    fn decimals(env: Env, data_id: BytesN<32>) -> u32;
    fn latest_round(env: Env, data_id: BytesN<32>, decimals: u32) -> ChainlinkRound;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChainlinkFeedConfig {
    pub proxy: Address,
    pub data_id: BytesN<32>,
    pub max_age_secs: u64,
}

#[contracttype]
#[derive(Clone)]
pub enum OracleDataKey {
    Admin,
    Decimals,
    Price(OracleAsset),
    GuardConfig(OracleAsset),
    ChainlinkFeed(OracleAsset),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MultiOracleGuardConfig {
    pub feeds: Vec<Address>,
    pub max_age_secs: u64,
    pub max_deviation_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardedPriceData {
    pub median_price: i128,
    pub min_price: i128,
    pub max_price: i128,
    pub spread_bps: u32,
    pub sources_used: u32,
    pub timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OraclePriceUpdated {
    pub asset: OracleAsset,
    pub price: i128,
    pub timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleGuardConfigured {
    pub asset: OracleAsset,
    pub feed_count: u32,
    pub max_age_secs: u64,
    pub max_deviation_bps: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleGuardVerified {
    pub asset: OracleAsset,
    pub median_price: i128,
    pub spread_bps: u32,
    pub sources_used: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleAdminUpdated {
    #[topic]
    pub new_admin: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleUpgraded {
    pub new_wasm_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChainlinkFeedConfigured {
    pub asset: OracleAsset,
    pub proxy: Address,
    pub data_id: BytesN<32>,
    pub max_age_secs: u64,
}

#[contract]
pub struct ParallaxOracle;

impl ParallaxOracle {
    fn extend_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    fn require_admin(env: &Env) -> Address {
        let admin: Address = env
            .storage()
            .instance()
            .get(&OracleDataKey::Admin)
            .expect("admin missing");
        admin.require_auth();
        Self::extend_instance(env);
        admin
    }

    fn normalize_price(price: i128, from_dec: u32, to_dec: u32) -> Result<i128, ParallaxError> {
        if from_dec == to_dec {
            return Ok(price);
        }
        if from_dec < to_dec {
            let factor = pow10_i128(to_dec - from_dec)?;
            price.checked_mul(factor).ok_or(ParallaxError::MathOverflow)
        } else {
            let factor = pow10_i128(from_dec - to_dec)?;
            Ok(price / factor)
        }
    }
}

#[contractimpl]
impl ParallaxOracle {
    /// Atomic CAP-0058 constructor. Standard SEP-40 decimals default to 7 (1.0x = 10_000_000).
    pub fn __constructor(env: Env, admin: Address, decimals: u32) {
        let dec = if decimals == 0 || decimals > 18 {
            7
        } else {
            decimals
        };
        env.storage().instance().set(&OracleDataKey::Admin, &admin);
        env.storage().instance().set(&OracleDataKey::Decimals, &dec);
        Self::extend_instance(&env);
    }

    /// SEP-40 standard: number of decimals used in `price` values.
    pub fn decimals(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&OracleDataKey::Decimals)
            .unwrap_or(7)
    }

    /// SEP-40 standard: latest price / share multiplier for `asset`.
    pub fn lastprice(env: Env, asset: OracleAsset) -> Option<OraclePriceData> {
        env.storage().persistent().get(&OracleDataKey::Price(asset))
    }

    pub fn admin(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&OracleDataKey::Admin)
            .expect("admin missing")
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        Self::require_admin(&env);
        env.storage()
            .instance()
            .set(&OracleDataKey::Admin, &new_admin);
        OracleAdminUpdated { new_admin }.publish(&env);
    }

    /// Admin updates the live share multiplier for a wrapper token (e.g. 10_000_000 = 1.0x).
    /// If `timestamp == 0`, uses the current ledger timestamp.
    pub fn set_price(
        env: Env,
        asset: OracleAsset,
        price: i128,
        timestamp: u64,
    ) -> Result<(), ParallaxError> {
        Self::require_admin(&env);
        if price <= 0 {
            return Err(ParallaxError::OraclePriceNonPositive);
        }
        let now = env.ledger().timestamp();
        let ts = if timestamp == 0 { now } else { timestamp };
        // A future-dated price would never count as stale.
        if ts > now {
            return Err(ParallaxError::InvalidParams);
        }
        let key = OracleDataKey::Price(asset.clone());
        env.storage()
            .persistent()
            .set(&key, &OraclePriceData { price, timestamp: ts });
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);

        OraclePriceUpdated {
            asset,
            price,
            timestamp: ts,
        }
        .publish(&env);
        Ok(())
    }

    /// Configures a 2-to-5 feed SEP-40 multi-oracle median guard (e.g. Reflector + RedStone + Pyth)
    /// enforcing freshness (`max_age_secs`) and max spread (`max_deviation_bps`, e.g. 250 = 2.5%).
    pub fn configure_guard(
        env: Env,
        asset: OracleAsset,
        feeds: Vec<Address>,
        max_age_secs: u64,
        max_deviation_bps: u32,
    ) -> Result<MultiOracleGuardConfig, ParallaxError> {
        Self::require_admin(&env);
        let len = feeds.len();
        if !(2..=MAX_GUARD_FEEDS).contains(&len) || max_age_secs == 0 || max_deviation_bps == 0 || max_deviation_bps > 5_000 {
            return Err(ParallaxError::InvalidParams);
        }
        let cfg = MultiOracleGuardConfig {
            feeds,
            max_age_secs,
            max_deviation_bps,
        };
        let key = OracleDataKey::GuardConfig(asset.clone());
        env.storage().persistent().set(&key, &cfg);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);

        OracleGuardConfigured {
            asset,
            feed_count: len,
            max_age_secs,
            max_deviation_bps,
        }
        .publish(&env);
        Ok(cfg)
    }

    pub fn guard_config(env: Env, asset: OracleAsset) -> Option<MultiOracleGuardConfig> {
        env.storage()
            .persistent()
            .get(&OracleDataKey::GuardConfig(asset))
    }

    /// Reads 2-5 SEP-40 feeds on-chain, discards stale/non-positive reads, computes the exact
    /// median price, and fails closed (`OracleDivergenceTooHigh`) if max-vs-min spread exceeds
    /// `max_deviation_bps`.
    pub fn guarded_median_price(
        env: Env,
        asset: OracleAsset,
    ) -> Result<GuardedPriceData, ParallaxError> {
        Self::extend_instance(&env);
        let cfg: MultiOracleGuardConfig = env
            .storage()
            .persistent()
            .get(&OracleDataKey::GuardConfig(asset.clone()))
            .ok_or(ParallaxError::OraclePriceMissing)?;

        let target_dec = Self::decimals(env.clone());
        let now = env.ledger().timestamp();
        let mut prices: [i128; 5] = [0; 5];
        let mut count: usize = 0;

        for feed_addr in cfg.feeds.iter() {
            let client = Sep40OracleClient::new(&env, &feed_addr);
            if let Some(data) = client.lastprice(&asset) {
                if data.price <= 0 {
                    continue;
                }
                // Stale, or dated further in the future than the freshness window: skip.
                if data.timestamp.abs_diff(now) > cfg.max_age_secs {
                    continue;
                }
                let feed_dec = client.decimals();
                let norm = Self::normalize_price(data.price, feed_dec, target_dec)?;
                if norm > 0 && count < 5 {
                    prices[count] = norm;
                    count += 1;
                }
            }
        }

        if count < 2 {
            return Err(ParallaxError::InsufficientOracleSources);
        }

        // Insertion sort (bounded <= 5 elements, no_std friendly)
        for i in 1..count {
            let key = prices[i];
            let mut j = i;
            while j > 0 && prices[j - 1] > key {
                prices[j] = prices[j - 1];
                j -= 1;
            }
            prices[j] = key;
        }

        let min_price = prices[0];
        let max_price = prices[count - 1];
        let median_price = if count % 2 == 1 {
            prices[count / 2]
        } else {
            (prices[count / 2 - 1] + prices[count / 2]) / 2
        };

        let spread_num = (max_price - min_price)
            .checked_mul(10_000)
            .ok_or(ParallaxError::MathOverflow)?;
        let spread_bps = (spread_num / median_price) as u32;
        if spread_bps > cfg.max_deviation_bps {
            return Err(ParallaxError::OracleDivergenceTooHigh);
        }

        OracleGuardVerified {
            asset,
            median_price,
            spread_bps,
            sources_used: count as u32,
        }
        .publish(&env);

        Ok(GuardedPriceData {
            median_price,
            min_price,
            max_price,
            spread_bps,
            sources_used: count as u32,
            timestamp: now,
        })
    }

    /// Links an asset to Chainlink's live Stellar Data Feeds shared proxy (`data_id` + freshness).
    pub fn configure_chainlink_feed(
        env: Env,
        asset: OracleAsset,
        proxy: Address,
        data_id: BytesN<32>,
        max_age_secs: u64,
    ) -> Result<ChainlinkFeedConfig, ParallaxError> {
        Self::require_admin(&env);
        if max_age_secs == 0 {
            return Err(ParallaxError::InvalidParams);
        }
        let cfg = ChainlinkFeedConfig {
            proxy: proxy.clone(),
            data_id: data_id.clone(),
            max_age_secs,
        };
        let key = OracleDataKey::ChainlinkFeed(asset.clone());
        env.storage().persistent().set(&key, &cfg);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND_TO);

        ChainlinkFeedConfigured {
            asset,
            proxy,
            data_id,
            max_age_secs,
        }
        .publish(&env);
        Ok(cfg)
    }

    pub fn chainlink_feed(env: Env, asset: OracleAsset) -> Option<ChainlinkFeedConfig> {
        env.storage()
            .persistent()
            .get(&OracleDataKey::ChainlinkFeed(asset))
    }

    /// Reads a fresh, positive price from Chainlink's shared Stellar Data Feeds proxy,
    /// scaled to this oracle's `decimals()`. Fails closed on stale, future, or non-positive reads.
    pub fn chainlink_price(env: Env, asset: OracleAsset) -> Result<OraclePriceData, ParallaxError> {
        Self::extend_instance(&env);
        let cfg: ChainlinkFeedConfig = env
            .storage()
            .persistent()
            .get(&OracleDataKey::ChainlinkFeed(asset))
            .ok_or(ParallaxError::OraclePriceMissing)?;

        let target_dec = Self::decimals(env.clone());
        let client = ChainlinkProxyClient::new(&env, &cfg.proxy);
        let round = match client.try_latest_round(&cfg.data_id, &target_dec) {
            Ok(Ok(r)) => r,
            _ => return Err(ParallaxError::OraclePriceMissing),
        };
        let price = round
            .answer
            .to_i128()
            .ok_or(ParallaxError::MathOverflow)?;
        if price <= 0 {
            return Err(ParallaxError::OraclePriceNonPositive);
        }
        let now = env.ledger().timestamp();
        if round.timestamp.abs_diff(now) > cfg.max_age_secs {
            return Err(ParallaxError::OraclePriceStale);
        }
        Ok(OraclePriceData {
            price,
            timestamp: round.timestamp,
        })
    }

    /// SEP-49 gated upgrade.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        Self::require_admin(&env);
        env.deployer()
            .update_current_contract(soroban_sdk::ContractExecutable::Wasm(new_wasm_hash.clone()));
        OracleUpgraded { new_wasm_hash }.publish(&env);
    }
}

#[cfg(test)]
mod security_test;

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        symbol_short,
        testutils::{Address as _, Ledger},
        vec, Env,
    };

    #[test]
    fn multi_oracle_median_guard_computes_median_filters_stale_and_halts_divergence() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_000_000);

        let admin = Address::generate(&env);
        // Deploy 3 independent SEP-40 feeds (different decimals: 7, 8, 7) + 1 aggregator guard
        let f1_id = env.register(ParallaxOracle, (&admin, &7u32));
        let f2_id = env.register(ParallaxOracle, (&admin, &8u32));
        let f3_id = env.register(ParallaxOracle, (&admin, &7u32));
        let guard_id = env.register(ParallaxOracle, (&admin, &7u32));

        let f1 = ParallaxOracleClient::new(&env, &f1_id);
        let f2 = ParallaxOracleClient::new(&env, &f2_id);
        let f3 = ParallaxOracleClient::new(&env, &f3_id);
        let guard = ParallaxOracleClient::new(&env, &guard_id);

        let nvda = OracleAsset::Other(symbol_short!("NVDA"));
        // Prices: $135.00, $135.80 (8 dec), $136.20 -> median $135.80, spread ~88 bps (< 250 bps)
        f1.set_price(&nvda, &1_350_000_000, &1_797_000_000);
        f2.set_price(&nvda, &13_580_000_000, &1_797_000_000);
        f3.set_price(&nvda, &1_362_000_000, &1_797_000_000);

        let feeds = vec![&env, f1_id.clone(), f2_id.clone(), f3_id.clone()];
        guard.configure_guard(&nvda, &feeds, &300u64, &250u32);

        let res = guard.guarded_median_price(&nvda);
        assert_eq!(res.sources_used, 3);
        assert_eq!(res.median_price, 1_358_000_000);
        assert!(res.spread_bps <= 90);

        // Stale feed (older than 300s) is discarded, leaving 2 fresh feeds -> still passes
        f3.set_price(&nvda, &1_362_000_000, &(1_797_000_000 - 400));
        let res2 = guard.guarded_median_price(&nvda);
        assert_eq!(res2.sources_used, 2);
        assert_eq!(res2.median_price, 1_354_000_000);

        // Second stale feed leaves only 1 source -> fails closed InsufficientOracleSources
        f2.set_price(&nvda, &13_580_000_000, &(1_797_000_000 - 400));
        assert_eq!(
            guard.try_guarded_median_price(&nvda),
            Err(Ok(ParallaxError::InsufficientOracleSources))
        );

        // Extreme divergence ($135.00 vs $145.00 = ~714 bps > 250 bps) -> fails closed OracleDivergenceTooHigh
        f2.set_price(&nvda, &14_500_000_000, &1_797_000_000);
        assert_eq!(
            guard.try_guarded_median_price(&nvda),
            Err(Ok(ParallaxError::OracleDivergenceTooHigh))
        );
    }

    #[contract]
    pub struct MockChainlinkProxy;

    #[contractimpl]
    impl MockChainlinkProxy {
        pub fn set_round(env: Env, data_id: BytesN<32>, answer: I256, timestamp: u64) {
            env.storage().persistent().set(
                &data_id,
                &ChainlinkRound {
                    answer,
                    round_id: 42,
                    timestamp,
                },
            );
        }

        pub fn decimals(_env: Env, _data_id: BytesN<32>) -> u32 {
            8
        }

        pub fn latest_round(env: Env, data_id: BytesN<32>, _decimals: u32) -> ChainlinkRound {
            env.storage().persistent().get(&data_id).unwrap()
        }
    }

    #[test]
    fn chainlink_proxy_adapter_reads_fresh_prices_and_rejects_stale_or_non_positive() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_798_000_000);

        let admin = Address::generate(&env);
        let oracle_id = env.register(ParallaxOracle, (&admin, &8u32));
        let oracle = ParallaxOracleClient::new(&env, &oracle_id);

        let proxy_id = env.register(MockChainlinkProxy, ());
        let proxy = MockChainlinkProxyClient::new(&env, &proxy_id);

        let mut raw_id = [0u8; 32];
        raw_id[0] = 0x01;
        raw_id[1] = 0xa0;
        let data_id = BytesN::from_array(&env, &raw_id);
        let asset = OracleAsset::Other(symbol_short!("NVDA"));

        oracle.configure_chainlink_feed(&asset, &proxy_id, &data_id, &300u64);
        proxy.set_round(&data_id, &I256::from_i128(&env, 13_542_000_000), &1_798_000_000);

        let got = oracle.chainlink_price(&asset);
        assert_eq!(got.price, 13_542_000_000);
        assert_eq!(got.timestamp, 1_798_000_000);

        // Stale round fails closed
        proxy.set_round(
            &data_id,
            &I256::from_i128(&env, 13_542_000_000),
            &(1_798_000_000 - 301),
        );
        assert_eq!(
            oracle.try_chainlink_price(&asset),
            Err(Ok(ParallaxError::OraclePriceStale))
        );

        // Non-positive round fails closed
        proxy.set_round(&data_id, &I256::from_i128(&env, 0), &1_798_000_000);
        assert_eq!(
            oracle.try_chainlink_price(&asset),
            Err(Ok(ParallaxError::OraclePriceNonPositive))
        );
    }
}
