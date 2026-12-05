# Parallax on Stellar Smart Contracts (Soroban v27 — Testnet Live)

> **"Wrappers quote. Shares decide."**  
> **Network Status:** Stellar **Testnet Live** (all 6 Soroban v27 contracts deployed and verified on-chain; Mainnet deployment intentionally pending Soroban audit & Mainnet CCTP receiver deployment).

---

## 1. Technical Baseline

- **Smart Contracts (`contracts/soroban/`):** Rust workspace on **`soroban-sdk = "27"`**, compiled for **`wasm32v1-none`** (`<= 128 KB`):
  - **`ParallaxBook`** (`crates/book`): Non-custodial standing limit order book with `min_shares` enforcement, persistent storage TTL extension, and bounded `batch_fill <= 20`.
  - **`WrapperRegistry`** (`crates/registry`): Active wrapper registry per ticker with live **SEP-40 Oracle** share multiplier resolution (`shares_per_token`) and pause checks.
  - **`ParallaxRouter`** (`crates/router`): On-chain asset swap router (`swap_asset_to_usdc`) converting native Stellar XLM SAC into settlement USDC before cross-chain burn.
  - **`ParallaxOracle`** (`crates/oracle`): SEP-40 compliant equity price and share-multiplier feed contract.
  - **`ParallaxCctpEntry`** (`crates/cctp-entry`): Circle CCTP V2 cross-chain entry contract encoding destination domain, 32-byte recipient address (Solana Ed25519 or EVM `0x`), ticker, and `min_shares_wad` on-chain with 10-stroop normalization.
  - **`MockCctpMessenger`** (`crates/mock-cctp`): Testnet-only CCTP messenger used until Stellar Mainnet Circle CCTP V2 flip.
  - **Standards:** CAP-0058 atomic `__constructor`, CAP-0067 `#[contractevent]`, typed `#[contracterror]`, dynamic `token.decimals()`, checked `i128` math, and SEP-49 gated `upgrade()`.
- **Official TypeScript SDK (`@parallaxtoken/stellar-sdk`):** Published on npm (`v0.1.0`) and integrated directly into `apps/web`, exporting `ParallaxCctpClient`, `ParallaxRouterClient`, `ParallaxBookClient`, `WrapperRegistryClient`, `Sep10Client`, and `Sep38Client` on top of `@stellar/stellar-sdk` v17+.
- **Honesty & Fail-Closed Policy:** Live quotes come from real Mainnet markets (Jupiter Solana xStocks, LI.FI Base→BSC bStocks, CoinGecko/Pyth XLM, Circle Iris fees). Unimplemented custodial SEP-24/SEP-38 anchor rails explicitly return disabled/`501`.

---

## 2. Deployed Contract Manifests

- **Stellar Testnet (Live):** Verified contract IDs and WASM hashes are recorded in [`.deployments/testnet.json`](.deployments/testnet.json):
  - `ParallaxBook`: `CBQBFMUKKWW5P6Y37NKRM77PSGZGAGXQKUE2LWKVJ34MUFGYY2OPES4G`
  - `WrapperRegistry`: `CCMRGJKG2OCHEK47CIWYDEMJIEXGFGZR3MSHCC3JFQSJ3AM55II5ZIZ4`
  - `ParallaxRouter`: `CBWWSPN2I662A5MB2RKZ55I7YCATWQJXDWFYATLF2SK3N5WAVA6DNZP5`
  - `ParallaxOracle`: `CBTJKZKIOEJUV2ELX7L3NB6D3W2KT7OPLBRGT2ZIC3TORNJFPMF54L42`
  - `ParallaxCctpEntry`: `CAKKM3V7OS7X5I76GNWHUCU4243KBCZ3G6CKGXEV34MZCIBYUJCBLT37`
  - `MockCctpMessenger`: `CBNVUPC44B2JWP3MUSC2VIGRLT2WA6EM4L657HCTXISVFIQ33XMURETI`
  - `Native XLM SAC`: `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
  - `Circle Testnet USDC SAC`: `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`
- **Stellar Mainnet (Live — Cross-Chain Core):** Recorded in [`.deployments/mainnet.json`](.deployments/mainnet.json):
  - `ParallaxCctpEntry`: `CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3` (wired to live Circle Mainnet CCTP V2 `CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL` & Circle Mainnet USDC `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75`; Solana `5`, Base `6`, Arbitrum `3`, X Layer `37` enabled)
  - `ParallaxRouter`: `CDAB7RYZNXUPLWCHVRJW6SC3EGH4NR6PSU2IZSEOUEEIFKQ5CYDUS3M6`
  - Phase 3 Native Orderbook (`ParallaxBook`, `WrapperRegistry`, `ParallaxOracle`): pending audit & native RWA issuer launch.

---

## 3. Build, Test & Static Analysis

```bash
cd contracts/soroban

# Run unit tests (auth, events, TTL, SEP-40 oracle, CCTP entry, proptest)
cargo test -- --nocapture

# Build optimized wasm32v1-none release artifacts
cargo build --target wasm32v1-none --release

# Run @parallaxtoken/stellar-sdk test suite (92 tests)
pnpm --filter @parallaxtoken/stellar-sdk test
```

---

## 4. Verify Deployed Testnet Contracts On-Chain

```bash
stellar contract info interface --id CAKKM3V7OS7X5I76GNWHUCU4243KBCZ3G6CKGXEV34MZCIBYUJCBLT37 --network testnet
```
