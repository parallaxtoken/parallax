# Parallax on Stellar Smart Contracts (Protocol 30 "Bell" — Mainnet & Testnet Live)

> **"Wrappers quote. Shares decide."**
> **Network Status:** Stellar **Mainnet Live** for two-way Tokenized US Stock & Native USDC Stablecoin Circle CCTP V2 bridging (`ParallaxCctpEntry` + Base Mainnet `ParallaxBaseReverseRouter` v2 + Circle `CctpForwarder`), plus all **9 Protocol 30 ("Bell")** Soroban contracts (`soroban-sdk 30.0.0`, `wasm32v1-none`, `<= 16.7 KB`) verified live on Stellar Testnet.

---

## 1. Technical Baseline

- **Smart Contracts (`contracts/soroban/`):** Rust workspace on **`soroban-sdk = "30.0.0"`** (`stellar-cli 30.0.1`), compiled for **`wasm32v1-none`** (`4.2 KB`–`34.2 KB`, strictly `<= 128 KB`, `65/65` contract tests passing, including exact-signature, event and randomized tests):
  - **`ParallaxCctpEntry` v2** (`crates/cctp-entry`): Live & upgraded on Stellar Mainnet (`CBI5…IZO3`, WASM `771438cc…1d45`, `27.6 KB`). Supports 1-signature USDC (`buy_stock_cross_chain_v2`) and 1-signature atomic Aquarius XLM→USDC→CCTP V2 (`buy_stock_cross_chain_with_xlm`, pinned to Mainnet Aquarius `CA6PU…CJBE`, works with 0 USDC trustline) with on-chain `delivery_recipient` and 10-stroop canonicalization.
  - **`ParallaxRouter`** (`crates/router`): Two-way asset router (`swap_asset_to_usdc` + `burn_stock_to_xlm`) for XLM ⇄ USDC / Stock conversion.
  - **`ParallaxOracle` v2** (`crates/oracle`): Multi-Oracle Median Price Guard (`guarded_median_price`, 250 bps circuit breaker).
  - **`ParallaxDepositRouter`** (`crates/deposit-router`): Deterministic Protocol 30 muxed deposit route registry (`u64 deposit_id`).
  - **`ParallaxAgentPolicy` v2** (`crates/agent-policy`): Delegated multi-recipient agent policy vault (`execute_agent_batch_payout`, per-tx + 24h daily caps).
  - **`ParallaxBatchRouter`** (`crates/batch-router`): Immutable, zero-admin 5-tx atomic CCTP V2 batch router (`3.8 KB`, returns `()` to fit Stellar's 16,384-byte event budget).
  - **`ParallaxBook`** (`crates/book`) & **`WrapperRegistry`** (`crates/registry`): Non-custodial share-equivalence standing order book with SEP-40 oracle multiplier resolution.
- **Base Mainnet EVM Contracts (`contracts/src/`):**
  - **`ParallaxBaseReverseRouter` v2 (`0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3`):** Immutable, zero-admin, zero-custody 1-click reverse router with KyberSwap `MetaAggregationRouterV2` (`0x6131B5fae19EA4f9D964eAc0408E4408b66337b5`) pinned as an immutable and Circle `CctpForwarder` (`CBZL2…DF5T`) hook validation enforced on-chain.
  - **`ParallaxCctpReceiver` (`0x341C73CbD8703F57394c62882F490265392d55eF`):** Base Mainnet share-floor receiver contract.
- **Official TypeScript SDK (`@parallaxtoken/stellar-sdk`):** Published on npm and integrated directly into `apps/web` (`106/106` tests passing).

---

## 2. Deployed Contract Manifests

- **Stellar Mainnet (Live):** Recorded in [`.deployments/mainnet.json`](.deployments/mainnet.json):
  - `ParallaxCctpEntry`: `CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3` (wired to Circle Mainnet TokenMessengerMinter `CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL` & Circle Mainnet USDC `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75`; Base Domain `6` & Solana Domain `5` enabled with `forward = true`)
  - `ParallaxRouter`: `CDAB7RYZNXUPLWCHVRJW6SC3EGH4NR6PSU2IZSEOUEEIFKQ5CYDUS3M6`
  - Circle Mainnet `CctpForwarder`: `CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T`
  - Base Mainnet `ParallaxBaseReverseRouter` v2 (`8453`): `0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3`
  - Base Mainnet `ParallaxCctpReceiver` (`8453`): `0x341C73CbD8703F57394c62882F490265392d55eF`
- **Stellar Testnet (Live — Protocol 30 "Bell"):** Recorded in [`.deployments/testnet.json`](.deployments/testnet.json):
  - `ParallaxAgentVault` (Parallax Agent): `CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK`
  - `ParallaxCctpEntry` v2 sandbox (Circle Testnet CCTP V2): `CC5JH55BDAF3ZOMUPXQE5I6ENN6DAQGGRB2MIVFGOWUBN537VRCRBGIA`
  - `ParallaxOracle` v2: `CDJLRUJIKHPMUQ5EK3HUBYS2NJMP7PYKPFGSQ5DHQPAFU2GLIBISLQ46`
  - `ParallaxDepositRouter`: `CDIZM36YYPIYPH2GOSL26S36HAE4QK6CCKXOF4DAXA5MYQFQQHK2CJ4U`
  - `ParallaxAgentPolicy` v2: `CCFHQJU4FPVP4CRYPJIGTOXV25POOSPLUK7REXOX53JFLBTBBT4RR2ZU`
  - `ParallaxRouter` (Two-Way P30): `CBARYJ24ZC6JB3XZCOTA6TQ7H7LJPLZGEWGB5S74EMRMZJJKAIBVM5FL`
  - `ParallaxBatchRouter` (P30): `CA2FUX2SCMZD4Z525WKAZB2SE3WGIBMO43UHHXHHNUORM2EZXX22RLET`
  - `ParallaxBook`: `CBQBFMUKKWW5P6Y37NKRM77PSGZGAGXQKUE2LWKVJ34MUFGYY2OPES4G`
  - `WrapperRegistry`: `CCMRGJKG2OCHEK47CIWYDEMJIEXGFGZR3MSHCC3JFQSJ3AM55II5ZIZ4`
  - `ParallaxCctpEntry`: `CAKKM3V7OS7X5I76GNWHUCU4243KBCZ3G6CKGXEV34MZCIBYUJCBLT37`

---

## 3. Build, Test & Verification

```bash
cd contracts/soroban
cargo test --workspace
stellar contract build
cd ../..

pnpm --filter @parallaxtoken/stellar-sdk test
pnpm --filter @parallax/web typecheck
pnpm test:hygiene
pnpm verify:judge
```
