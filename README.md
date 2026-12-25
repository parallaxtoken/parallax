<p align="center">
  <img src="docs/media/parallax-banner.svg" width="100%" alt="Parallax — The real price of a tokenized stock, net of the wrapper" />
</p>

<p align="center">
  <a href="https://web-mu-rosy-80.vercel.app"><img alt="Live App" src="https://img.shields.io/badge/Live%20App-Vercel%20Mainnet-00B07A?style=for-the-badge"></a>
  <a href="STELLAR.md"><img alt="Stellar Smart Contracts" src="https://img.shields.io/badge/Stellar-Protocol%2030%20Bell-7D00FF?style=for-the-badge&logo=stellar"></a>
  <a href="https://www.npmjs.com/package/@parallaxtoken/stellar-sdk"><img alt="npm SDK" src="https://img.shields.io/badge/npm-@parallaxtoken%2Fstellar--sdk-CB3837?style=for-the-badge&logo=npm"></a>
  <a href="https://github.com/parallaxtoken/parallax/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/parallaxtoken/parallax/ci.yml?style=for-the-badge&label=CI"></a>
  <img alt="custody" src="https://img.shields.io/badge/custody-non--custodial-00B07A?style=for-the-badge">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-16130E?style=for-the-badge"></a>
</p>

<p align="center">
  <b>Wrappers quote. Shares decide.</b><br />
  <b>Non-custodial US stock &amp; real-world asset (RWA) execution from Stellar Mainnet (`USDC` &amp; `XLM`) via Soroban, SEP-53, and Circle CCTP V2.</b>
</p>

> **Live Mainnet Web App:** [https://web-mu-rosy-80.vercel.app](https://web-mu-rosy-80.vercel.app) · **Clean USDC/XLM Swap:** [`/app/swap`](https://web-mu-rosy-80.vercel.app/app/swap) · **Orbit Hub:** [`/app/orbit`](https://web-mu-rosy-80.vercel.app/app/orbit)  
> **Live Two-Way Mainnet Round-Trip Proof:** Real Stellar Mainnet `20.00 XLM` → Base Mainnet **`0.01623505 NVDAc`** → **1-Click Hardened `ParallaxBaseReverseRouter` v2 (`0xEf6A…5cf3`)** → **Zero-Popup Stellar `CctpForwarder` Auto-Delivery (`2.287046 USDC`)** → **`19.0812 XLM`** back in the user's `G…` wallet in under `4` minutes (see [Verified Mainnet Evidence](#verified-mainnet-evidence)).

---

## Contents

[Verified Mainnet Evidence](#verified-mainnet-evidence) · [Stellar Hacks: Full Orbit (Protocol 30) Additions](#stellar-hacks-full-orbit-protocol-30-additions) · [What Parallax Does](#what-parallax-does) · [How It Works](#how-it-works) · [Direct Stock Ownership on Stellar (Coming Soon)](#direct-stock-ownership-on-stellar-coming-soon) · [How Parallax Differs](#how-parallax-differs-from-existing-stellar-protocols) · [SDK Integration](#sdk-integration) · [Run Locally](#run-locally) · [Repository Map](#repository-map)

---

## Verified Mainnet Evidence

Every contract and settlement hop below is live and publicly verifiable on-chain ([`.deployments/mainnet.json`](.deployments/mainnet.json) · [`EVIDENCE.md`](EVIDENCE.md)):

| Component / Settlement Hop | Network | Mainnet Proof |
| :--- | :--- | :--- |
| **`ParallaxCctpEntry` (Soroban v27)** | Stellar Mainnet | [`CBI5TAWZE6…IZO3`](https://stellar.expert/explorer/public/contract/CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3) (Circle Mainnet CCTP V2) |
| **`ParallaxRouter` (Soroban v27)** | Stellar Mainnet | [`CDAB7RYZNX…S3M6`](https://stellar.expert/explorer/public/contract/CDAB7RYZNXUPLWCHVRJW6SC3EGH4NR6PSU2IZSEOUEEIFKQ5CYDUS3M6) |
| **`ParallaxCctpReceiver` & `WrapperRegistry`** | Base Mainnet (`8453`) | [`0x341C…55eF`](https://basescan.org/address/0x341C73CbD8703F57394c62882F490265392d55eF) & [`0x10fB…2D89`](https://basescan.org/address/0x10fB97e94f31659c706848e70600cfC73CcF2D89) (Sourcify `exact_match`) |
| **`ParallaxBaseReverseRouter` v2 (Immutable / Pinned KyberSwap)** | Base Mainnet (`8453`) | [`0xEf6A…5cf3`](https://basescan.org/address/0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3) (Deploy Tx [`0x1bd8…cb8d`](https://basescan.org/tx/0x1bd82814b1d7938479a957283f31d0bfb7a161c53e934798783e7588dab0cb8d), pinned `0x6131…37b5`, `CctpForwarder` enforced on-chain) |
| **Round-Trip Forward · `20.00 XLM` → `2.3939 USDC` (SDEX)** | Stellar Mainnet | [`236c6e90…9a3a76`](https://stellar.expert/explorer/public/tx/236c6e90d91b20f22bc2e9a39c8850abe55fcb856b58b0e7d9e0349b889a3a76) (Ledger `66173260`) |
| **Round-Trip Forward · `ParallaxCctpEntry` Burn (`2.3413 USDC`)** | Stellar Mainnet | [`aa4645d6…889d56`](https://stellar.expert/explorer/public/tx/aa4645d675b81736871a3d8ba1f2e4d6faf55c390eb46a6dc666122b67889d56) (Ledger `66173264`) |
| **Round-Trip Forward · Circle CCTP Mint + `NVDAc` Delivery** | Base Mainnet (`8453`) | Mint [`0xf3fc5a…4e276c`](https://basescan.org/tx/0xf3fc5a7597f4b5a3739166313adb613aa579c6cea17f89baeeec2ce3674e276c) (`2.288629 USDC`) → Auto-Swap [`0x08e048…e0d716`](https://basescan.org/tx/0x08e0486d631a522c3e3fcb1630bc60cb7b714132e50952cbdd98e38debe0d716) (**`0.01623505 NVDAc`** into `0x7BA4…F4B1`) |
| **Round-Trip Reverse · 1-Click `ParallaxBaseReverseRouter` v2 Sell** | Base Mainnet (`8453`) | [`0x26b4d1…72ffea`](https://basescan.org/tx/0x26b4d19d040b43c63a9d206e933331d7ae518935bc636053997dfa850672ffea) (**`0.01623505 NVDAc` → `2.287343 USDC`** burned to Circle Stellar `CctpForwarder`) |
| **Round-Trip Reverse · Zero-Popup Stellar `CctpForwarder` Delivery** | Stellar Mainnet | [`19fb9e26…aa743d`](https://stellar.expert/explorer/public/tx/19fb9e26606b0127a1608f94b52ae8cb4e9c9942988c7523dcbb955c77aa743d) (Ledger `66173299` · **`2.287046 USDC`** auto-delivered to `GAUHMVC…IKH`, Circle fee `$0.000297`) |
| **Round-Trip Reverse · Stellar SDEX `USDC` → Native `XLM`** | Stellar Mainnet | [`9191caed…07ab73`](https://stellar.expert/explorer/public/tx/9191caedad4438ff8b420f8c051824721a5e0397586d873c5f1d9396a507ab73) (Ledger `66173305` · **`19.0812 XLM`** credited to `GAUHMVC…IKH`) |
| **Earlier Mainnet Stock Proof (`NVDAc`)** | Stellar → Base | Burn [`b3fc4710…39ef51`](https://stellar.expert/explorer/public/tx/b3fc4710d2fd5232ca0dc508465caf33dadc08cedb9a393961545682fa39ef51) → Mint [`0xc329c2…cd96be`](https://basescan.org/tx/0xc329c244b3c8f7c1008c477eb7b4f6d143f79ec16f3e931b09cd9d3706cd96be) → Swap [`0x5325df…9dc5e5`](https://basescan.org/tx/0x5325df23e4a8867470c9f26b1c7c3bbf84b05142a88c1401b6d05c6d009dc5e5) (`0.00659544 NVDAc`) |
| **Official TypeScript SDK** | npm | [`@parallaxtoken/stellar-sdk@0.1.0`](https://www.npmjs.com/package/@parallaxtoken/stellar-sdk) (`92/92` tests) |

---

## Stellar Hacks: Full Orbit (Protocol 30) Additions

To keep scope attribution transparent for judges, the Mainnet CCTP V2 cross-chain stock execution pipeline above was built prior to **Stellar Hacks: Full Orbit**. The following **Protocol 30 ("Bell")** contracts, two-way Stock ⇄ XLM reverser, Zebra-style multi-wallet exchange, agentic multi-account batch payouts, live APIs, CLI tools, and Testnet deployments were built and verified for **Full Orbit** (`soroban-sdk 30.0.0`, `stellar-cli 30.0.1`, `wasm32v1-none`, all WASMs `4 KB`–`17 KB`, `17/17` Rust unit tests passing with zero warnings):

| Full Orbit Deliverable | Live Proof / Endpoint |
| :--- | :--- |
| **1. Protocol 30 Workspace & CI Upgrade (`soroban-sdk 30.0.0`)** | All `8` Soroban contracts upgraded to Protocol 30 (`ContractExecutable::Wasm`, Spec Shaking v2, `<= 128 KB`), Horizon archival burn lookup fallback in `/api/cctp/status`, and `stellar-cli 30.0.1` CI gate. |
| **2. Xebra-Style Dedicated Stablecoin Swap (`USDC` / `XLM`)** | Clean single-card [`/app/swap`](https://web-mu-rosy-80.vercel.app/app/swap) + [`/app/orbit`](https://web-mu-rosy-80.vercel.app/app/orbit) · Live API [`/api/orbit/bridge-quote`](https://web-mu-rosy-80.vercel.app/api/orbit/bridge-quote?payAsset=XLM&amount=25&destChain=base&destAsset=USDC) (Stellar `XLM`/`USDC` ⇄ Base, Binance `BSC` via Across, Solana `USDC` ATA, and Stellar native SDEX). |
| **3. 1-Click Two-Way Reverse Off-Ramp (`Stock → USDC / XLM`)** | Live Base Mainnet `ParallaxBaseReverseRouter` v2 [`0xEf6A…5cf3`](https://basescan.org/address/0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3) (immutable, pinned KyberSwap, exact approval) · Live Mainnet Sell Tx [`0x26b4d1…72ffea`](https://basescan.org/tx/0x26b4d19d040b43c63a9d206e933331d7ae518935bc636053997dfa850672ffea) → Zero-Popup Stellar `CctpForwarder` Auto-Delivery [`19fb9e26…aa743d`](https://stellar.expert/explorer/public/tx/19fb9e26606b0127a1608f94b52ae8cb4e9c9942988c7523dcbb955c77aa743d) → `XLM` [`9191caed…07ab73`](https://stellar.expert/explorer/public/tx/9191caedad4438ff8b420f8c051824721a5e0397586d873c5f1d9396a507ab73) · Testnet `burn_stock_to_xlm` [`18990a…86058`](https://stellar.expert/explorer/testnet/tx/18990a640f3486ce5c7dc4998a51abb7d141910c3ea5df5dacce6347e7586058). |
| **4. Agentic Multi-Recipient Batch Payouts (`ParallaxAgentPolicy` v2)** | Stellar Testnet [`CCFHQJ…R2ZU`](https://stellar.expert/explorer/testnet/contract/CCFHQJU4FPVP4CRYPJIGTOXV25POOSPLUK7REXOX53JFLBTBBT4RR2ZU) · Live Atomic Multi-Account Tx [`a6e4d0…246214`](https://stellar.expert/explorer/testnet/tx/a6e4d0312350452dbd71251f540a36ff7d358a5efc149671d015ecfd2a246214) · Natural-language batch planner [`/api/agent/batch`](https://web-mu-rosy-80.vercel.app/app/orbit) + CLI `pnpm parallax:cli batch`. |
| **5. 3-Source Multi-Oracle Median Guard, Muxed Deposit Router & 5-Tx Atomic Batch Router** | Testnet `ParallaxOracle` v2 [`CDJLRU…LQ46`](https://stellar.expert/explorer/testnet/contract/CDJLRUJIKHPMUQ5EK3HUBYS2NJMP7PYKPFGSQ5DHQPAFU2GLIBISLQ46) · `ParallaxDepositRouter` [`CDIZM3…CJ4U`](https://stellar.expert/explorer/testnet/contract/CDIZM36YYPIYPH2GOSL26S36HAE4QK6CCKXOF4DAXA5MYQFQQHK2CJ4U) · Zero-Admin `ParallaxBatchRouter` [`CA2FUX…RLET`](https://stellar.expert/explorer/testnet/contract/CA2FUX2SCMZD4Z525WKAZB2SE3WGIBMO43UHHXHHNUORM2EZXX22RLET) (`3.8 KB` WASM, `5`-tx `16,384`-byte event-safe cap) · Live API [`/api/oracle/guard?ticker=NVDA`](https://web-mu-rosy-80.vercel.app/api/oracle/guard?ticker=NVDA) |
| **6. Stateless MCP Server, `llms.txt`, OpenAPI, `CctpForwarder` Auto-Claim & Judge Verifier** | Public AI-Agent MCP [`POST /mcp`](https://web-mu-rosy-80.vercel.app/mcp) · [`/llms.txt`](https://web-mu-rosy-80.vercel.app/llms.txt) · [`/api/openapi.json`](https://web-mu-rosy-80.vercel.app/api/openapi.json) · Zero-popup auto-relay & permissionless `CctpForwarder::mint_and_forward` claim at [`/app/claim`](https://web-mu-rosy-80.vercel.app/app/claim) · Root [`AGENTS.md`](AGENTS.md) + `pnpm verify:judge` |

---

## What Parallax Does

Tokenized US equities (`NVDA`, `AAPL`, `TSLA`, `MSFT`, `GOOGL`, `AMZN`, `META`, `SPY`, `QQQ`) trade across multiple issuers (**bStocks**, **Ondo**, **xStocks**, and **Base Mainnet `*c`**) at different token units, spreads, and liquidity depths.

- **The Shelf (`/app`):** Compares tokenized equities in **real shares per dollar** using live on-chain unit multipliers and independent market feeds, with issuer color legends, clean sector filters, 7-day weighing charts, and Dark/Light mode.
- **Non-Custodial Buy from Stellar (`/app/t/[ticker]`):** Connect **Freighter** on Stellar Mainnet, pay in **`USDC`** or native **`XLM`** (swapped atomically via Stellar's native SDEX `pathPaymentStrictSend` with automatic USDC trustline setup), sign a SEP-53 wallet intent, and receive verified tokenized stocks (`NVDAc`, `TSLAc`, `AAPLc`, `MSFTc`, `GOOGLc`, `AMZNc`, `METAc`, `wtSPYM`, `wtQQQM`) straight in your Base Mainnet wallet — or route to Solana (`xStocks`) and BNB Chain (`bStocks`).
- **Recovery & Transparency (`/docs`, `/app/claim`):** Full protocol documentation, verified on-chain evidence links, and permissionless `/app/claim` settlement & recovery for any Stellar burn hash.

---

## How It Works

```mermaid
flowchart LR
  U["Stellar Wallet (Freighter)"] -->|"1. Pay XLM (native SDEX) or USDC"| E["ParallaxCctpEntry (Soroban v27)"]
  U -.->|"SEP-53 Signed Delivery Intent"| S["/api/cctp/intent & /settle"]
  E -->|"2. Burn USDC via Circle CCTP V2"| C["Circle Iris Attestation & Forwarder"]
  C -->|"3. Mint native USDC on Base (8453)"| S
  S -->|"4. KyberSwap / LI.FI Base Auto-Swap"| W["Real Stock (NVDAc..wtQQQM) in User Wallet"]
```

1. **Live Multi-Venue Quoting (`/api/cctp/quote`):** Aggregates live equity quotes (Jupiter Solana xStocks, LI.FI Base/BSC, Binance Web3), Pyth Hermes `XLM/USD`, and Circle Iris forwarding fees (protected by Convex serializable `irisBudget`).
2. **Native Stellar `XLM` or `USDC` Entry:** Paying in `XLM` executes an atomic `Operation.pathPaymentStrictSend` on Stellar's built-in SDEX/AMM (adding a Circle USDC trustline if missing). Freighter then signs an off-chain **SEP-53** message binding the user's destination wallet before burning USDC on `ParallaxCctpEntry` (`@parallaxtoken/stellar-sdk`).
3. **Automatic Real Stock Delivery (`/api/cctp/settle`):** Once Circle CCTP V2 confirms on Base Mainnet, the settler verifies the on-chain Soroban burn + SEP-53 signature and swaps USDC into real Base Mainnet stock (`NVDAc`…`wtQQQM`) via KyberSwap (with LI.FI fallback) directly into the user's wallet.

---

## Direct Stock Ownership on Stellar (Coming Soon)

Today, deep tokenized US equity liquidity lives primarily on Base Mainnet, Solana, and BNB Chain. Parallax brings real-world assets to Stellar in three deliberate stages:

- **Stage 1 (Live Mainnet):** Pay `USDC` or `XLM` on Stellar Mainnet → automatic delivery of real tokenized stocks (`NVDAc`, `TSLAc`, `AAPLc`, `MSFTc`, `GOOGLc`, `AMZNc`, `METAc`, `wtSPYM`, `wtQQQM`) directly into your Base Mainnet wallet via Soroban + Circle CCTP V2.
- **Stage 2 (In Rollout):** Expanded best-share multi-chain auto-delivery across Base Mainnet, Solana xStocks, and BNB Chain bStocks.
- **Stage 3 (Coming Soon — Direct Ownership on Stellar Network):** Buy, hold, and own **1:1 Proof-of-Reserve backed US stocks and real-world assets directly inside your Stellar wallet** through Soroban `ParallaxBook`, `WrapperRegistry`, and SEP-40 oracles (all `6` Soroban contracts are already deployed & verified on Stellar Testnet in [`.deployments/testnet.json`](.deployments/testnet.json)).

---

## How Parallax Differs from Existing Stellar Protocols

| Protocol | Primary Focus | How Parallax Complements & Differs |
| :--- | :--- | :--- |
| **Pods** *(SCF RWA)* | Permissioned Soroban RFQ settlement for allowlisted institutional market makers | Parallax unlocks **public, non-custodial US equity liquidity today** from Stellar Mainnet (`USDC` & `XLM`) into Base Mainnet, Solana, and BSC, normalizing every wrapper into true shares (`Wrappers quote. Shares decide.`). |
| **DeFindex** *(SCF DeFi)* | Composable SEP-56 automated yield vault strategies | Parallax focuses on **cross-issuer tokenized-stock execution & share-floor protection** (not yield vaults) and ships a public TypeScript SDK (`@parallaxtoken/stellar-sdk`) on npm. |
| **Raw Circle CCTP V2** | Base USDC burn/mint transport across chains | Raw CCTP only bridges USDC; Parallax adds **native SDEX `XLM` routing, SEP-53 signed-intent stock auto-delivery (`NVDAc`…`wtQQQM`), real-share normalization, 10-stroop canonical rounding, and `/app/claim` recovery**. |

---

## SDK Integration

Install the public TypeScript SDK from npm ([`@parallaxtoken/stellar-sdk`](https://www.npmjs.com/package/@parallaxtoken/stellar-sdk), source in [`packages/stellar-sdk`](packages/stellar-sdk/README.md)):

```bash
npm install @parallaxtoken/stellar-sdk
```

- `ParallaxCctpClient` — prepares `buy_stock_cross_chain` Soroban transactions
- `ParallaxRouterClient` — prepares `swap_asset_to_usdc` Soroban transactions
- `ParallaxBookClient` & `WrapperRegistryClient` — standing order book and on-chain share multiplier clients
- `Sep10Client` & `Sep38Client` — Stellar SEP-10 WebAuth and SEP-38 RFQ helpers

---

## Run Locally

```bash
# 1. Install dependencies
pnpm install

# 2. One-command judge & evaluator verification
pnpm verify:judge

# 3. Build @parallaxtoken/stellar-sdk & run test suites
pnpm --filter @parallaxtoken/stellar-sdk build
pnpm --filter @parallaxtoken/stellar-sdk test
pnpm test:hygiene
pnpm parallax:cli quote --ticker NVDA --amount 5 --pay USDC

# 4. Start the web app (http://localhost:3000 & http://localhost:3000/app/orbit)
pnpm dev

# 5. Build & test Stellar Protocol 30 ("Bell") Soroban contracts (stellar-cli 30.0.1)
cd contracts/soroban
cargo test --workspace
stellar contract build
```

---

## Repository Map

```text
apps/
  web/                Next.js 15 app (Home, Shelf, Stock Buy, /docs, /app/claim, APIs, Convex)
contracts/
  soroban/crates/     Soroban v27 Rust contracts (book, registry, router, oracle, cctp-entry, mock-cctp, types)
  src/                EVM Solidity contracts (ParallaxBook.sol, WrapperRegistry.sol, ParallaxCctpReceiver.sol)
  solana/             Optional Anchor CCTP forwarder scaffold
packages/
  stellar-sdk/        Public @parallaxtoken/stellar-sdk TypeScript SDK on npm (integrated into apps/web)
  registry/           Asset catalog, Base/Solana/BSC verified stocks, Stellar Testnet/Mainnet config
  kernel/             Unit-safe fixed-point math, stroop conversions, session clock
  binance/            Binance Web3 & RWA market data client
  independent/        Independent equity reference price feeds (Yahoo/Nasdaq)
  verify/             Deterministic offline fill verifier CLI
services/
  keeper/             Autonomous keeper engine & Supabase SQL schema
tests/
  hygiene/            Automated protocol hygiene & invariant checks
  e2e/                End-to-end verification suites
.deployments/         Verified Mainnet (mainnet.json) & Testnet (testnet.json) contract manifests
```

---

## License

MIT License. Copyright (c) 2026 Parallax Protocol.
