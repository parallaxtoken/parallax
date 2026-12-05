# Parallax Protocol: Cross-Chain & Native Stellar Stocks Roadmap

This roadmap outlines the **3-Stage evolution** of **Parallax Protocol** from **non-custodial cross-chain stock execution from Stellar** to **native & 1:1 pegged tokenized stocks held directly inside Stellar wallets**.

## Strategic 3-Stage Evolution

| Stage | Name | What Ships | How Stocks Are Held |
|---|---|---|---|
| **Stage 1 (Active on Testnet → Mainnet v1)** | **Non-Custodial Cross-Chain Stock Buying from Stellar (Circle CCTP V2)** | Connect Stellar wallet (Freighter or Instant Testnet Wallet) right inside **Shelf** (`/app/t/[ticker]`) → select destination network (**Solana xStocks**, **Binance BSC bStocks**, **Base**, or **X Layer**) → paste non-custodial destination wallet (validated live via `/api/recipient`) → pay with `USDC` or `XLM` via `@parallax/stellar-sdk` (`ParallaxRouter` + `ParallaxCctpEntry`) with `min_shares` enforcement and `/app/claim` recovery. | Real tokenized stocks delivered directly to the user's non-custodial destination wallet (Solana / BSC / Base / X Layer) — zero custody. |
| **Stage 2 (Mainnet v2)** | **Unified Best-Share Multi-Chain Routing + Return Rail** | Automated best-share routing across Solana, BSC, Base, and X Layer + **Reverse Return Rail** (sell stocks on destination chain → Circle CCTP V2 burn back into **Stellar USDC**). | Full round-trip: `Stellar Coin -> Real Tokenized Stock -> Stellar USDC`. |
| **Stage 3 (Coming Soon on Stellar)** | **Native & 1:1 Pegged Stocks Directly on Stellar** | **(3A) Vault-Backed Pegged Form:** Regulated/multisig vault holds exact underlying stocks, publishes Proof-of-Reserve + live `shares_per_token` to `ParallaxOracle` (SEP-40), and mints 1:1 redeemable pegged SACs on Stellar.<br>**(3B) Compliance-Preserving Native RWA Bridge:** Partner with regulated issuers via Axelar ITS / LayerZero OFT + SEP-57 so equities settle **natively on Stellar** inside `ParallaxBook` + `WrapperRegistry`. | Hold pegged or issuer-native tokenized stocks directly inside Stellar wallets. |

---

## Engineering Milestones

### Completed & Live
- [x] **Soroban v27 Contracts on Stellar Testnet (6/6 deployed):** `ParallaxBook`, `WrapperRegistry`, `ParallaxRouter` (`swap_asset_to_usdc`), `ParallaxOracle` (SEP-40), `ParallaxCctpEntry`, and `MockCctpMessenger` (`.deployments/testnet.json`).
- [x] **Official `@parallaxtoken/stellar-sdk` Published & Integrated:** Published `v0.1.0` publicly on npm (`https://www.npmjs.com/package/@parallaxtoken/stellar-sdk`), added `ParallaxCctpClient` & `ParallaxRouterClient` (92/92 unit tests passing), and integrated directly into `apps/web`.
- [x] **Unified Shelf & Cross-Chain UI (`apps/web`):** Streamlined navigation (`Home`, `Shelf`, `Docs`), embedded Cross-Chain Buy inside each stock page, Dark/Light mode toggle, unified Stellar Wallet Connect (Freighter + Instant Testnet Wallet), instant 0ms USDC/XLM live pricing, and `/docs` technical guide.
- [x] **Production Backend & Live Market APIs:** Deployed to Vercel (`sin1`), dedicated Supabase Postgres (5 RLS tables), Convex Cloud (`irisBudget` rate-limiter + `cctpTransfers`), Jupiter Solana Mainnet (9 xStocks), LI.FI (Base→BSC bStocks), Binance Web3 (21 chains), and Circle Iris.
- [x] **Base Mainnet CCTP Receiver Deployed (`chainId 8453`):** Live `WrapperRegistry` (`0x10fB97e94f31659c706848e70600cfC73CcF2D89`) and `ParallaxCctpReceiver` (`0x341C73CbD8703F57394c62882F490265392d55eF`) on Base Mainnet with LI.FI Diamond + Uniswap SwapRouter02 allowlisted.
- [x] **Automated Verification:** 620/620 protocol hygiene checks + 92/92 SDK tests + 4/4 Foundry Base CCTP tests passing.

### Pending Deployment & Next Milestones
- [ ] **Security Audit & Stellar Mainnet Deployment:** Third-party Soroban audit + deploy `ParallaxBook`, `WrapperRegistry`, `ParallaxRouter`, `ParallaxOracle`, and `ParallaxCctpEntry` (wired to real Circle Mainnet CCTP V2 TokenMessenger) to Stellar Mainnet.
- [ ] **Solana Mainnet Option B & Optional Anchor Forwarder:** Wire 1-click Phantom/Solflare Jupiter swap for direct CCTP USDC delivery (optional `contracts/solana/` Anchor forwarder ready for future automated CPI).
- [ ] **Mainnet Flip & Custom Domain:** Flip `STELLAR_NETWORK=mainnet`, configure custom production domain, and enable end-to-end Mainnet bridging.
- [x] **Public npm Release of `@parallaxtoken/stellar-sdk`:** Published `@parallaxtoken/stellar-sdk@0.1.0` publicly on npm.
- [ ] **Hosted Stellar Keeper Mesh & Licensed SEP-24 Anchors:** Multi-region keeper daemon for Phase 3 standing orders and licensed fiat on/off-ramp integration.
- [ ] **Phase 3 Native & 1:1 Pegged Stellar Stocks:** Proof-of-Reserve vaults + SEP-40 oracles + regulated RWA issuer onboarding on Stellar Mainnet.
