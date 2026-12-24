#![no_std]

//! ParallaxBatchRouter (Protocol 30 "Bell"):
//! Immutable, zero-admin, zero-custody atomic multi-recipient cross-chain stock router.
//!
//! Inspired by XebraBatchRouter's Stellar event-size finding: Stellar caps contract events
//! plus return value at 16,384 bytes (`tx_max_contract_events_size_bytes`), which fits up to
//! 5 Circle CCTP V2 cross-chain burns in ONE user signature. `batch_buy_stocks` intentionally
//! returns `()` (void) so the return value never pushes a 5-transfer batch over 16,384 bytes.
//! If any single leg fails, the entire transaction rolls back atomically and 0 stroops move.

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, Address, BytesN, Env,
    Symbol, Vec,
};

/// Hard cap matching Stellar's 16,384-byte `tx_max_contract_events_size_bytes` limit
/// across 5 Circle CCTP V2 forwarded burns (~2.9 KB events per burn).
pub const MAX_CCTP_BATCH: u32 = 5;

/// Wire-compatible copy of `parallax_cctp_entry::CrossChainRouteMode`.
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

/// Wire-compatible copy of `parallax_cctp_entry::CrossChainStockRequest`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CrossChainStockRequest {
    pub user: Address,
    pub amount: i128,
    pub destination_domain: u32,
    pub route_mode: CrossChainRouteMode,
    pub mint_recipient: BytesN<32>,
    pub ticker: Symbol,
    pub min_shares_wad: i128,
    pub max_fee: i128,
    pub min_finality_threshold: u32,
    pub approval_expiration_ledger: u32,
    pub max_wrapper_fee: i128,
    pub deadline: u64,
}

#[contractclient(name = "CctpEntryClient")]
pub trait CctpEntryInterface {
    fn buy_stock_cross_chain(env: Env, req: CrossChainStockRequest) -> BytesN<32>;
}

#[contracttype]
#[derive(Clone)]
pub enum BatchKey {
    CctpEntry,
}

/// Error codes start at 100 so they never collide with `ParallaxCctpEntry` errors (1..30).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum BatchRouterError {
    EmptyBatch = 100,
    BatchTooLarge = 101,
    SignerMismatch = 102,
}

#[contract]
pub struct ParallaxBatchRouter;

#[contractimpl]
impl ParallaxBatchRouter {
    /// Immutable constructor pinning the deployed `ParallaxCctpEntry` address.
    /// Zero admin, zero upgradeability, zero custody.
    pub fn __constructor(env: Env, cctp_entry: Address) {
        env.storage()
            .instance()
            .set(&BatchKey::CctpEntry, &cctp_entry);
    }

    pub fn cctp_entry(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&BatchKey::CctpEntry)
            .expect("cctp_entry missing")
    }

    /// Execute 1..=5 cross-chain stock burns atomically in one signature.
    /// Returns `()` intentionally to preserve Stellar's 16,384-byte event+return budget.
    pub fn batch_buy_stocks(
        env: Env,
        user: Address,
        requests: Vec<CrossChainStockRequest>,
    ) -> Result<(), BatchRouterError> {
        user.require_auth();

        let count = requests.len();
        if count == 0 {
            return Err(BatchRouterError::EmptyBatch);
        }
        if count > MAX_CCTP_BATCH {
            return Err(BatchRouterError::BatchTooLarge);
        }

        let entry_addr: Address = env
            .storage()
            .instance()
            .get(&BatchKey::CctpEntry)
            .expect("cctp_entry missing");
        let entry = CctpEntryClient::new(&env, &entry_addr);

        for req in requests.iter() {
            if req.user != user {
                return Err(BatchRouterError::SignerMismatch);
            }
            let _ = entry.buy_stock_cross_chain(&req);
        }

        Ok(())
    }
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;
    use parallax_cctp_entry::{
        ParallaxCctpEntry, ParallaxCctpEntryClient, DOMAIN_BASE, DOMAIN_SOLANA, DOMAIN_XLAYER,
    };
    use parallax_mock_cctp::MockCctpMessenger;
    use soroban_sdk::{
        symbol_short,
        testutils::{Address as _, Ledger},
        token::{StellarAssetClient, TokenClient},
        vec, BytesN, Env,
    };

    fn evm_recipient(env: &Env, tail: u8) -> BytesN<32> {
        let mut raw = [0u8; 32];
        for b in raw.iter_mut().skip(12) {
            *b = tail;
        }
        BytesN::from_array(env, &raw)
    }

    #[test]
    fn batch_buy_executes_multi_chain_atomically_and_enforces_five_tx_cap() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_798_000_000);
        env.ledger().set_sequence_number(100);

        let admin = Address::generate(&env);
        let fee_recipient = Address::generate(&env);
        let user = Address::generate(&env);
        let other = Address::generate(&env);
        let token_admin = Address::generate(&env);

        let usdc_id = env
            .register_stellar_asset_contract_v2(token_admin.clone())
            .address();
        StellarAssetClient::new(&env, &usdc_id).mint(&user, &500_000_000); // $50 USDC

        let mock_cctp = env.register(MockCctpMessenger, (&27u32,));
        let entry_id = env.register(
            ParallaxCctpEntry,
            (
                &admin,
                &usdc_id,
                &mock_cctp,
                &fee_recipient,
                &25u32,
                &3_000_000i128,
                &10_000_000i128,
                &1_000_000_000_000i128,
            ),
        );
        let entry_client = ParallaxCctpEntryClient::new(&env, &entry_id);

        for (dom, evm_style) in [(DOMAIN_BASE, true), (DOMAIN_SOLANA, false), (DOMAIN_XLAYER, true)] {
            entry_client.set_domain(&dom, &evm_style, &true, &1_500_000, &true);
        }

        let batch_id = env.register(ParallaxBatchRouter, (&entry_id,));
        let batch_client = ParallaxBatchRouterClient::new(&env, &batch_id);

        let mk = |u: &Address, dom: u32, mode: CrossChainRouteMode, recip: BytesN<32>, ticker| {
            CrossChainStockRequest {
                user: u.clone(),
                amount: 50_000_000, // $5
                destination_domain: dom,
                route_mode: mode,
                mint_recipient: recip,
                ticker,
                min_shares_wad: 10_000_000_000_000_000,
                max_fee: 1_000_000,
                min_finality_threshold: 1000,
                approval_expiration_ledger: 150,
                max_wrapper_fee: 5_000_000,
                deadline: 1_798_003_600,
            }
        };

        // 1. Atomic 3-chain batch (Base NVDA + Solana AAPL + X Layer TSLA) in 1 signature
        // Also verifies wire-compatibility between ParallaxBatchRouter's types and ParallaxCctpEntry!
        let reqs = vec![
            &env,
            mk(&user, DOMAIN_BASE, CrossChainRouteMode::DirectBase, evm_recipient(&env, 0xAA), symbol_short!("NVDA")),
            mk(&user, DOMAIN_SOLANA, CrossChainRouteMode::DirectSolana, BytesN::from_array(&env, &[0xBB; 32]), symbol_short!("AAPL")),
            mk(&user, DOMAIN_XLAYER, CrossChainRouteMode::DirectXLayer, evm_recipient(&env, 0xCC), symbol_short!("TSLA")),
        ];
        batch_client.batch_buy_stocks(&user, &reqs);
        assert_eq!(entry_client.seq(), 3);
        assert_eq!(TokenClient::new(&env, &usdc_id).balance(&batch_id), 0);

        // 2. Rejects empty batch
        let empty: Vec<CrossChainStockRequest> = Vec::new(&env);
        assert_eq!(
            batch_client.try_batch_buy_stocks(&user, &empty),
            Err(Ok(BatchRouterError::EmptyBatch))
        );

        // 3. Rejects signer mismatch
        let mismatched = vec![
            &env,
            mk(&other, DOMAIN_BASE, CrossChainRouteMode::DirectBase, evm_recipient(&env, 0xDD), symbol_short!("NVDA")),
        ];
        assert_eq!(
            batch_client.try_batch_buy_stocks(&user, &mismatched),
            Err(Ok(BatchRouterError::SignerMismatch))
        );

        // 4. Rejects > 5 transfers (protects Stellar's 16,384-byte event limit)
        let mut six: Vec<CrossChainStockRequest> = Vec::new(&env);
        for i in 1u8..=6 {
            six.push_back(mk(
                &user,
                DOMAIN_BASE,
                CrossChainRouteMode::DirectBase,
                evm_recipient(&env, i),
                symbol_short!("NVDA"),
            ));
        }
        assert_eq!(
            batch_client.try_batch_buy_stocks(&user, &six),
            Err(Ok(BatchRouterError::BatchTooLarge))
        );
    }
}
