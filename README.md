<p align="center">
  <img src="docs/media/parallax-banner.svg" width="100%" alt="Parallax — The real price of a tokenized stock, net of the wrapper" />
</p>

<p align="center">
  <a href="https://web-mu-rosy-80.vercel.app"><img alt="Live App" src="https://img.shields.io/badge/Live%20App-Vercel%20Production-00B07A?style=for-the-badge"></a>
  <a href="STELLAR.md"><img alt="Stellar Smart Contracts" src="https://img.shields.io/badge/Stellar-Soroban%20v27-7D00FF?style=for-the-badge&logo=stellar"></a>
  <a href="https://github.com/parallaxtoken/parallax"><img alt="license" src="https://img.shields.io/badge/license-MIT-16130E?style=for-the-badge"></a>
  <img alt="custody" src="https://img.shields.io/badge/custody-non--custodial-00B07A?style=for-the-badge">
</p>

> **Live Web App:** [https://web-mu-rosy-80.vercel.app](https://web-mu-rosy-80.vercel.app)  
> **Honest Network Status:** Live **Stellar Mainnet** Soroban v27 contracts (`ParallaxCctpEntry` wired to Circle Mainnet CCTP V2 + `ParallaxRouter`) and **Base Mainnet** (`ParallaxCctpReceiver` + `WrapperRegistry`) are deployed and verified ([`.deployments/mainnet.json`](.deployments/mainnet.json)), alongside live Mainnet market quotes (Jupiter Solana xStocks, LI.FI Base→BSC bStocks, Binance Web3, Circle Iris fees) and full Stellar Testnet sandbox contracts ([`.deployments/testnet.json`](.deployments/testnet.json)).

<p align="center">
  <b>Wrappers quote. Shares decide.</b><br />
  <b>Non-custodial tokenized stock execution from Stellar via Soroban &amp; Circle CCTP V2.</b>
</p>

---

## Contents

[What Parallax Does](#what-parallax-does) · [How It Works](#how-it-works) · [Deployment Status (Live vs. Pending)](#deployment-status-live-vs-pending) · [Architecture](#architecture) · [SDK Integration](#sdk-integration) · [Run Locally](#run-locally) · [Repository Map](#repository-map)

---

## What Parallax Does

Tokenized US equities (`NVDA`, `AAPL`, `TSLA`, `MSFT`, `GOOGL`, `AMZN`, `META`, `SPY`, `QQQ`) trade across multiple issuers (**Ondo**, **bStocks**, **xStocks**) and chains at different token units, spreads, and liquidity depths.

- **The Shelf (`/app`):** Compares tokenized equities in **real shares per dollar** using live on-chain unit multipliers and independent market references, with 7-day weighing charts and instant Dark/Light mode.
- **Non-Custodial Buy from Stellar (`/app/t/[ticker]`):** Connect a Stellar wallet (**Freighter** or 1-click **Instant Testnet Wallet**), pick a destination network (**Solana**, **Binance BSC**, **Base**, or **X Layer**), paste your destination wallet (validated live via `/api/recipient`), pay with **USDC** or **XLM**, and burn on-chain with a user-signed minimum share floor.
- **In-App Documentation (`/docs`):** Clear breakdown of the protocol, background execution pipeline, and the 3-stage path to native & 1:1 pegged stocks on Stellar.

---

## How It Works

```mermaid
flowchart LR
  U[Stellar Wallet: Freighter / Instant Testnet] -->|1. Pay XLM or USDC| R[ParallaxRouter.wasm]
  R -->|2. swap_asset_to_usdc if XLM| E[ParallaxCctpEntry.wasm]
  E -->|3. Burn USDC + encode recipient & min_shares| C[Circle CCTP V2 / Iris]
  C -->|4. Attest & forward USDC| D[Destination Chain: Solana / BSC / Base / X Layer]
  D -->|5. Deliver real tokenized stock| W[User Non-Custodial Wallet]
```

1. **Live Price & Route Quoting:** `/api/cctp/quote` pulls live prices and routes from Jupiter (Solana xStocks), LI.FI (Base→BSC bStocks), CoinGecko/Pyth (`XLM/USD`), and Circle Iris forwarding fees (rate-limited via Convex `irisBudget`).
2. **Stellar On-Chain Entry (`@parallax/stellar-sdk`):** `ParallaxRouterClient` swaps `XLM` → settlement `USDC` on-chain when paying in XLM; `ParallaxCctpClient` submits `buy_stock_cross_chain` on `ParallaxCctpEntry` with your 32-byte destination address and `min_shares_wad` floor.
3. **Destination Settlement & Recovery:** Real stocks settle directly into the destination wallet you pasted (zero custody held by Parallax). Unfinished/edge-case burns can be tracked and recovered via `/app/claim`.
4. **Native Stocks on Stellar (Phase 3 — Coming Soon):** Once regulated RWA issuers and 1:1 Proof-of-Reserve vaults (verified via SEP-40 oracles) launch on Stellar Mainnet, native Stellar Asset Contract (SAC) stocks will settle directly inside `ParallaxBook` + `WrapperRegistry`.

---

## Deployment Status (Live vs. Pending)

### Deployed & Live Today
- **Web App (`apps/web`):** Live on Vercel Production (`sin1`, Node 22.x, **Stellar Mainnet**) at [https://web-mu-rosy-80.vercel.app](https://web-mu-rosy-80.vercel.app) — Home (`/`), Shelf (`/app`), Stock Buy (`/app/t/[ticker]`), Docs (`/docs`), Claim Recovery (`/app/claim`).
- **Stellar Mainnet Soroban v27 (LIVE — Circle CCTP V2):** `ParallaxCctpEntry` (`CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3`, wired to live Circle Mainnet CCTP V2 `CAE2G5Z7...NFTXL` with Solana, Base, Arbitrum, and X Layer domains enabled) & `ParallaxRouter` (`CDAB7RYZNXUPLWCHVRJW6SC3EGH4NR6PSU2IZSEOUEEIFKQ5CYDUS3M6`) — see [`.deployments/mainnet.json`](.deployments/mainnet.json).
- **Verified Live Mainnet Stock Delivery (Stellar → Base Mainnet `NVDAc`):** Burn [`b3fc4710...39ef51`](https://stellar.expert/explorer/public/tx/b3fc4710d2fd5232ca0dc508465caf33dadc08cedb9a393961545682fa39ef51) (Ledger `65855878`, SEP-53 signed intent) → Circle CCTP V2 mint [`0xc329c2...cd96be`](https://basescan.org/tx/0xc329c244b3c8f7c1008c477eb7b4f6d143f79ec16f3e931b09cd9d3706cd96be) → Base Mainnet auto-swap [`0x5325df...9dc5e5`](https://basescan.org/tx/0x5325df23e4a8867470c9f26b1c7c3bbf84b05142a88c1401b6d05c6d009dc5e5) (**`0.00659544 NVDAc`** delivered directly to [`0x7BA4...F4B1`](https://basescan.org/token/0xb20000000000000000000078ee7ce2fE4908108C?a=0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1)) — full trail in [`EVIDENCE.md`](EVIDENCE.md).
- **Stellar Testnet Soroban v27 Contracts (6/6 deployed):** `ParallaxBook`, `WrapperRegistry`, `ParallaxRouter`, `ParallaxOracle`, `ParallaxCctpEntry`, `MockCctpMessenger` — see [`.deployments/testnet.json`](.deployments/testnet.json).
- **Dedicated Supabase Postgres (`ap-southeast-1`):** 5 RLS tables migrated (`quotes`, `keeper_actions`, `orders_cache`, `sessions`, `cctp_transfers`).
- **Convex Cloud (Production):** Live `irisBudget` serializable rate-limiter and `cctpTransfers` transfer log.
- **Live Authenticated External APIs:** Jupiter Solana Mainnet (9 flagship xStocks), LI.FI (Base→BSC bStocks), Binance Web3 (21 chains), Circle Iris, CoinGecko/Pyth XLM.
- **Official SDK (`@parallaxtoken/stellar-sdk`):** Published live on npm (`@parallaxtoken/stellar-sdk@0.1.0`), tested (`92/92` unit tests), and integrated directly into `apps/web`.
- **Base Mainnet CCTP Receiver (`chainId 8453`, LIVE):** `ParallaxCctpReceiver` (`0x341C73CbD8703F57394c62882F490265392d55eF`) & `WrapperRegistry` (`0x10fB97e94f31659c706848e70600cfC73CcF2D89`) with LI.FI Diamond and Uniswap SwapRouter02 allowlisted — see [`.deployments/mainnet.json`](.deployments/mainnet.json).
- **Legacy BSC Mainnet Contracts:** `ParallaxBook.sol` (`0xa440a217B64c01659A1c911b795371C3C2e1A13e`) & `WrapperRegistry.sol` (`0xdDf50D8e6C4283eAD3A28878AF2bb604c1F6B2ea`).

### Pending to Be Deployed
- **Solana Mainnet Execution:** Live via **Option B** (direct CCTP USDC + 1-click Phantom/Solflare Jupiter Swap API — \$0 program rent); optional custom Anchor forwarder (`contracts/solana/`) ready whenever automated CPI is desired.
- **Phase 3 Stellar Mainnet Contracts (`ParallaxBook`, `WrapperRegistry`, `ParallaxOracle`):** Pending third-party audit & regulated RWA issuer onboarding on Stellar Mainnet.
- **Custom Domain & Hosted Stellar Keeper Daemon:** Custom production domain + always-on Stellar keeper service for Phase 3 native standing orders.
- **Phase 3 Native & 1:1 Pegged Stocks on Stellar:** Vault-backed Proof-of-Reserve pegged SACs + regulated RWA issuer onboarding on Stellar Mainnet.

---

## How Parallax Differs from Existing Stellar Protocols

| Protocol | Primary Focus | How Parallax Complements & Differs |
|---|---|---|
| **Pods** *(SCF RWA)* | Permissioned Soroban RFQ settlement for allowlisted institutional market makers | Parallax unlocks **public, non-custodial US equity liquidity today** across Solana xStocks, Base, and BSC directly from Stellar via Circle CCTP V2, normalizing wrappers into real shares (`Wrappers quote. Shares decide.`). |
| **DeFindex** *(SCF DeFi)* | Composable SEP-56 automated yield vault strategies | Parallax focuses on **cross-issuer tokenized-stock execution & share-floor protection** (not yield vaults) and ships a standalone TypeScript SDK (`@parallaxtoken/stellar-sdk`) for wallets and integrators. |
| **Raw Circle CCTP V2** | Base USDC burn/mint transport across chains | Raw CCTP only bridges USDC; Parallax adds **real-share normalization, live multi-chain route quoting (Jupiter + LI.FI + Circle Iris), on-chain `min_shares_wad` enforcement, 10-stroop zero-residual normalization, and `/app/claim` recovery**. |

---

## SDK Integration

Parallax ships its own TypeScript SDK on npm ([`@parallaxtoken/stellar-sdk`](https://www.npmjs.com/package/@parallaxtoken/stellar-sdk), source in [`packages/stellar-sdk`](packages/stellar-sdk/README.md)), directly integrated into `apps/web`:

- `ParallaxCctpClient` — prepares `buy_stock_cross_chain` Soroban transactions
- `ParallaxRouterClient` — prepares `swap_asset_to_usdc` Soroban transactions
- `ParallaxBookClient` & `WrapperRegistryClient` — standing order book and on-chain share multiplier clients
- `Sep10Client` & `Sep38Client` — Stellar SEP-10 WebAuth and SEP-38 RFQ helpers

---

## Run Locally

```bash
# 1. Install dependencies
pnpm install

# 2. Build @parallaxtoken/stellar-sdk & run tests (92 SDK tests + 620 protocol hygiene checks)
pnpm --filter @parallaxtoken/stellar-sdk build
pnpm --filter @parallaxtoken/stellar-sdk test
pnpm test:hygiene

# 3. Start the web app (http://localhost:3000)
pnpm dev

# 4. Build & test Stellar Soroban v27 contracts
cd contracts/soroban
cargo test
cargo build --target wasm32v1-none --release
```

---

## Repository Map

```text
apps/
  web/                Next.js 15 app (Home, Shelf, Stock Buy, /docs, /app/claim, APIs, Convex)
contracts/
  soroban/crates/     Soroban v27 Rust contracts (book, registry, router, oracle, cctp-entry, mock-cctp, types)
  src/                EVM Solidity contracts (ParallaxBook.sol, WrapperRegistry.sol, ParallaxCctpReceiver.sol)
packages/
  stellar-sdk/        Official @parallax/stellar-sdk TypeScript SDK (integrated into apps/web)
  registry/           Asset catalog, CCTP route specs, Stellar Testnet/Mainnet config
  kernel/             Unit-safe fixed-point math, stroop conversions, session clock
  binance/            Binance Web3 & RWA market data client
  independent/        Independent equity reference price feeds (Yahoo/Nasdaq)
  verify/             Deterministic offline fill verifier CLI
services/
  keeper/             Autonomous keeper engine & Supabase SQL schema
tests/
  hygiene/            620 automated protocol hygiene & invariant checks
  e2e/                End-to-end verification suites
.deployments/         Verified Testnet manifest (testnet.json) & Mainnet checklist (mainnet.json)
```

---

## License

MIT License. Copyright (c) 2026 Parallax Protocol.
