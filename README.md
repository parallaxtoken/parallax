<p align="center">
  <img src="docs/media/parallax-banner.svg" width="100%" alt="Parallax — The real price of a tokenized stock, net of the wrapper" />
</p>

<p align="center">
  <a href="https://web-mu-rosy-80.vercel.app"><img alt="Live App" src="https://img.shields.io/badge/Live%20App-Vercel%20Mainnet-00B07A?style=for-the-badge"></a>
  <a href="#demo-video"><img alt="Demo Video" src="https://img.shields.io/badge/Demo%20Video-1080p%20Walkthrough-16130E?style=for-the-badge"></a>
  <a href="STELLAR.md"><img alt="Stellar Smart Contracts" src="https://img.shields.io/badge/Stellar-Protocol%2030%20Bell-7D00FF?style=for-the-badge&logo=stellar"></a>
  <a href="https://www.npmjs.com/package/@parallaxtoken/stellar-sdk"><img alt="npm SDK" src="https://img.shields.io/badge/npm-@parallaxtoken%2Fstellar--sdk-CB3837?style=for-the-badge&logo=npm"></a>
  <a href="https://github.com/parallaxtoken/parallax/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/parallaxtoken/parallax/ci.yml?style=for-the-badge&label=CI"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-16130E?style=for-the-badge"></a>
</p>

<p align="center">
  <b>Wrappers quote. Shares decide.</b><br />
  <b>1-signature US stock &amp; stablecoin execution from Stellar Mainnet (<code>USDC</code> &amp; native <code>XLM</code>) via Soroban Protocol 30, Aquarius AMM, and Circle CCTP V2.</b>
</p>

> **Live Mainnet Web App:** [https://web-mu-rosy-80.vercel.app](https://web-mu-rosy-80.vercel.app) · **Shelf:** [`/app`](https://web-mu-rosy-80.vercel.app/app) · **Clean USDC/XLM Swap:** [`/app/swap`](https://web-mu-rosy-80.vercel.app/app/swap) · **Parallax Agent:** [`/app/orbit`](https://web-mu-rosy-80.vercel.app/app/orbit)  
> **Live Mainnet 1-Sig Buy + Zero-Freighter-Popup Direct `XLM` Return (`2m 25s`, `2026-12-28`):** Upgraded `ParallaxCctpEntry` v2 (`CBI5…IZO3`, [`112ba8bf…1642`](https://stellar.expert/explorer/public/tx/112ba8bf6adc997001a13bc17c78187ff5073118ad287b62c5e7ea1ed5061642)) + Mainnet Aquarius pool `CA6PU…CJBE` ([`34a58cba…f214`](https://stellar.expert/explorer/public/tx/34a58cbaad64cfe7bfac0a4660dfa55263c9968dbf903e2d59d7394ee37ef214)) executed a **1-signature Mainnet `XLM → NVDAc` buy** (`use_contract_swap = true`: [`b301194d…3bdc`](https://stellar.expert/explorer/public/tx/b301194dd6913c6cee8a4c1e0042c13aa30a20d319f75e18f9a89d1234263bdc) → Base Mint [`0x49404a…2d5e`](https://basescan.org/tx/0x49404af1b3f36e151a8dc34274de0e5320146b12a6e6ef6cafec1f0f3cc72d5e), plus earlier [`b86a79c7…0d84`](https://stellar.expert/explorer/public/tx/b86a79c7b7c7cd91f898c726f23be8a7043eed26b77ba04da9db19c8727f0d84) → **`0.01528821 NVDAc`** [`0x8ca6f2…e907a`](https://basescan.org/tx/0x8ca6f2628333d366446877f81cd5f1bf1c66cf4c9e3ff48264f3939227ce907a)), followed by a **Base Reverse Sell** ([`0xb7424e…4079`](https://basescan.org/tx/0xb7424ecdc0bc24b59df891453a4663ebd0b696202e03530bc9bb42e941364079)) that **automatically minted Circle `CctpForwarder` ([`b240d17c…3892`](https://stellar.expert/explorer/public/tx/b240d17cd86c4f59de264e420e8991d383d9ea6aef9a676678a0b657846b3892)) and deposited `24.3015306 XLM` directly into the user's Stellar wallet ([`d6a1a8a5…9dab`](https://stellar.expert/explorer/public/tx/d6a1a8a535681fb20932f587549b30e47c5968efb6bee78293e644c5ff089dab)) with `0` Freighter clicks**!

---

## Contents

[Demo Video](#demo-video) · [Verified Mainnet Evidence](#verified-mainnet-evidence) · [Stellar Hacks: Full Orbit (Dec 14–29, 2026) Additions](#stellar-hacks-full-orbit-dec-1429-2026-additions) · [Honest Status & Scope Attribution](#honest-status--scope-attribution) · [What Parallax Does](#what-parallax-does) · [How It Works](#how-it-works) · [Direct Stock Ownership on Stellar (Coming Soon)](#direct-stock-ownership-on-stellar-coming-soon) · [How Parallax Differs](#how-parallax-differs-from-existing-stellar-protocols) · [SDK Integration](#sdk-integration) · [How to run](#how-to-run) · [Repository Map](#repository-map)

---

## Demo Video

<p align="center">
  <a href="docs/media/parallax-demo-1080p.mp4">
    <img src="docs/media/parallax-demo.webp" width="100%" alt="Parallax Product Walkthrough — Autoplaying Animation (Click for Full 1080p HD Video with Audio)" />
  </a>
</p>

<p align="center">
  <a href="docs/media/parallax-demo-1080p.mp4"><b>▶ Watch Full HD Video with Stereo Audio (<code>docs/media/parallax-demo-1080p.mp4</code>)</b></a><br />
  <sub>48s Full HD · 30fps · H.264 + Stereo Audio — Autoplays inline above; covers <b>The Shelf</b> (tokenized US equities), <b>1-Signature XLM → NVDAc Buy</b>, <b>1-Click Sell &amp; Zero-Popup Direct XLM Return</b>, <b>Swap</b>, and <b>Parallax Agent</b>.</sub>
</p>

---

## Verified Mainnet Evidence

Every contract and settlement hop below is live and publicly verifiable on-chain ([`.deployments/mainnet.json`](.deployments/mainnet.json) · [`EVIDENCE.md`](EVIDENCE.md)):

| Component / Settlement Hop | Network | Mainnet Proof |
| :--- | :--- | :--- |
| **`ParallaxCctpEntry` v2 (Protocol 30 · 1-Sig USDC & Dual-Mode Aquarius XLM)** | Stellar Mainnet | [`CBI5TAWZE6…IZO3`](https://stellar.expert/explorer/public/contract/CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3) · Upload [`44846e5a…3381`](https://stellar.expert/explorer/public/tx/44846e5a6eab470670874285e2aa9c3f9d4eb0efa5d06fc74bd3bc70e9fe3381) · Upgrade [`112ba8bf…1642`](https://stellar.expert/explorer/public/tx/112ba8bf6adc997001a13bc17c78187ff5073118ad287b62c5e7ea1ed5061642) · WASM `771438cc…1d45` (`27.6 KB`) |
| **Pinned Aquarius Mainnet XLM/USDC Pool (`0.05%` fee)** | Stellar Mainnet | [`CA6PUJLBYK…CJBE`](https://stellar.expert/explorer/public/contract/CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE) · `set_xlm_swap_pool` Tx [`34a58cba…f214`](https://stellar.expert/explorer/public/tx/34a58cbaad64cfe7bfac0a4660dfa55263c9968dbf903e2d59d7394ee37ef214) |
| **LIVE 1-Sig `XLM → Aquarius → CCTP` Burn (`20 XLM → 2.1924 USDC`, `2026-12-28`)** | Stellar Mainnet | [`b86a79c7…0d84`](https://stellar.expert/explorer/public/tx/b86a79c7b7c7cd91f898c726f23be8a7043eed26b77ba04da9db19c8727f0d84) (Ledger `66234932`, `1` Freighter signature, `0.00436 XLM` gas, on-chain `delivery_recipient`) |
| **LIVE 1-Sig Base Mint + `0.01528821 NVDAc` Auto-Delivery (`2026-12-28`)** | Base Mainnet (`8453`) | Mint [`0x200489…32d65`](https://basescan.org/tx/0x200489852559e4363de7771b8ec1924f720951240651e2a19b05de20f5d32d65) → Auto-Swap [`0x8ca6f2…e907a`](https://basescan.org/tx/0x8ca6f2628333d366446877f81cd5f1bf1c66cf4c9e3ff48264f3939227ce907a) (**`0.01528821 NVDAc`** into `0x7BA4…F4B1`) |
| **LIVE Reverse Sell + Zero-Popup Stellar Return (`2026-12-28`)** | Base → Stellar | Sell [`0xb7424e…4079`](https://basescan.org/tx/0xb7424ecdc0bc24b59df891453a4663ebd0b696202e03530bc9bb42e941364079) → Auto `CctpForwarder` [`b240d17c…3892`](https://stellar.expert/explorer/public/tx/b240d17cd86c4f59de264e420e8991d383d9ea6aef9a676678a0b657846b3892) → **Zero-Popup Direct `24.3015 XLM` Deposit** [`d6a1a8a5…9dab`](https://stellar.expert/explorer/public/tx/d6a1a8a535681fb20932f587549b30e47c5968efb6bee78293e644c5ff089dab) (`0` Freighter clicks!) |
| **LIVE Robinhood Chain Round Trip, `AAPL` (`2027-01-01`)** | Stellar ↔ Robinhood | Buy [`fee993ec…3ea9`](https://stellar.expert/explorer/public/tx/fee993ec307f9ba6d17f0b5bcd405b21929639c63c24cd015a42f7d4b4463ea9) → `0.00615195 AAPL` delivered [`0x6ae16a…70e8`](https://robinhoodchain.blockscout.com/tx/0x6ae16a7f815fb4faab5194bb702edb597ef5f3c2c080d60f91c56725e91270e8) → Sell [`0xb2480a…636f`](https://robinhoodchain.blockscout.com/tx/0xb2480a0d19df40db956e92ea8ca9626c24f20c7a44ada904cedcaed85529636f) → `16.7403669 XLM` paid [`889e496e…91e3`](https://stellar.expert/explorer/public/tx/889e496e89cdb2c24a510b8356ec8c1ebdc5c646a8e0f0c3c2b27534017f91e3) ([every step](EVIDENCE.md)) |
| **`ParallaxRouter` (Soroban)** | Stellar Mainnet | [`CDAB7RYZNX…S3M6`](https://stellar.expert/explorer/public/contract/CDAB7RYZNXUPLWCHVRJW6SC3EGH4NR6PSU2IZSEOUEEIFKQ5CYDUS3M6) |
| **`ParallaxCctpReceiver` & `WrapperRegistry`** | Base Mainnet (`8453`) | [`0x341C…55eF`](https://basescan.org/address/0x341C73CbD8703F57394c62882F490265392d55eF) & [`0x10fB…2D89`](https://basescan.org/address/0x10fB97e94f31659c706848e70600cfC73CcF2D89) (Sourcify `exact_match`) |
| **`ParallaxBaseReverseRouter` v2 (Immutable / Pinned KyberSwap)** | Base Mainnet (`8453`) | [`0xEf6A…5cf3`](https://basescan.org/address/0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3) (Deploy Tx [`0x1bd8…cb8d`](https://basescan.org/tx/0x1bd82814b1d7938479a957283f31d0bfb7a161c53e934798783e7588dab0cb8d), pinned `0x6131…37b5`, `CctpForwarder` enforced on-chain) |
| **Round-Trip Forward · `20.00 XLM` → `2.3939 USDC` (SDEX)** | Stellar Mainnet | [`236c6e90…9a3a76`](https://stellar.expert/explorer/public/tx/236c6e90d91b20f22bc2e9a39c8850abe55fcb856b58b0e7d9e0349b889a3a76) (Ledger `66173260`) |
| **Round-Trip Forward · `ParallaxCctpEntry` Burn (`2.3413 USDC`)** | Stellar Mainnet | [`aa4645d6…889d56`](https://stellar.expert/explorer/public/tx/aa4645d675b81736871a3d8ba1f2e4d6faf55c390eb46a6dc666122b67889d56) (Ledger `66173264`) |
| **Round-Trip Forward · Circle CCTP Mint + `NVDAc` Delivery** | Base Mainnet (`8453`) | Mint [`0xf3fc5a…4e276c`](https://basescan.org/tx/0xf3fc5a7597f4b5a3739166313adb613aa579c6cea17f89baeeec2ce3674e276c) (`2.288629 USDC`) → Auto-Swap [`0x08e048…e0d716`](https://basescan.org/tx/0x08e0486d631a522c3e3fcb1630bc60cb7b714132e50952cbdd98e38debe0d716) (**`0.01623505 NVDAc`** into `0x7BA4…F4B1`) |
| **Round-Trip Reverse · 1-Click `ParallaxBaseReverseRouter` v2 Sell** | Base Mainnet (`8453`) | [`0x26b4d1…72ffea`](https://basescan.org/tx/0x26b4d19d040b43c63a9d206e933331d7ae518935bc636053997dfa850672ffea) (**`0.01623505 NVDAc` → `2.287343 USDC`** burned to Circle Stellar `CctpForwarder`) |
| **Round-Trip Reverse · Zero-Popup Stellar `CctpForwarder` Delivery** | Stellar Mainnet | [`19fb9e26…aa743d`](https://stellar.expert/explorer/public/tx/19fb9e26606b0127a1608f94b52ae8cb4e9c9942988c7523dcbb955c77aa743d) (Ledger `66173299` · **`2.287046 USDC`** auto-delivered to `GAUHMVC…IKH`, Circle fee `$0.000297`) |
| **Round-Trip Reverse · Stellar SDEX `USDC` → Native `XLM`** | Stellar Mainnet | [`9191caed…07ab73`](https://stellar.expert/explorer/public/tx/9191caedad4438ff8b420f8c051824721a5e0397586d873c5f1d9396a507ab73) (Ledger `66173305` · **`19.0812 XLM`** credited to `GAUHMVC…IKH`) |
| **Earlier Mainnet Stock Proof (`NVDAc`)** | Stellar → Base | Burn [`b3fc4710…39ef51`](https://stellar.expert/explorer/public/tx/b3fc4710d2fd5232ca0dc508465caf33dadc08cedb9a393961545682fa39ef51) → Mint [`0xc329c2…cd96be`](https://basescan.org/tx/0xc329c244b3c8f7c1008c477eb7b4f6d143f79ec16f3e931b09cd9d3706cd96be) → Swap [`0x5325df…9dc5e5`](https://basescan.org/tx/0x5325df23e4a8867470c9f26b1c7c3bbf84b05142a88c1401b6d05c6d009dc5e5) (`0.00659544 NVDAc`) |
| **Official TypeScript SDK** | npm / Workspace | [`@parallaxtoken/stellar-sdk`](https://www.npmjs.com/package/@parallaxtoken/stellar-sdk) (`99/99` tests passing on workspace `main`) |

---

## Stellar Hacks: Full Orbit (Dec 14–29, 2026) Additions

To keep scope attribution transparent for judges (only work built during `Dec 14–29, 2026` is scored), the initial v1 Mainnet CCTP V2 cross-chain pipeline (`Dec 5–6`) and initial Protocol 30 scaffold (`Dec 11`) were built prior to the submission window. Everything below was designed, built, tested, and deployed **during the Full Orbit submission window (`2026-12-24` – `2026-12-28`, commits `ae82e2d..HEAD`)** using `soroban-sdk 30.0.0`, `stellar-cli 30.0.1`, and `wasm32v1-none` (`19/19` Rust tests, `99/99` SDK tests, `8/8` envelope parser tests):

| Full Orbit Deliverable (`Dec 14–28, 2026`) | Live Proof / Endpoint |
| :--- | :--- |
| **1. 1-Signature Stellar Mainnet Execution (`ParallaxCctpEntry` v2 + Aquarius XLM→USDC→CCTP V2)** | Live Mainnet upgrade of [`CBI5…IZO3`](https://stellar.expert/explorer/public/contract/CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3) (Tx [`112ba8bf…1642`](https://stellar.expert/explorer/public/tx/112ba8bf6adc997001a13bc17c78187ff5073118ad287b62c5e7ea1ed5061642)) + pinned Aquarius pool `CA6PU…CJBE` (Tx [`34a58cba…f214`](https://stellar.expert/explorer/public/tx/34a58cbaad64cfe7bfac0a4660dfa55263c9968dbf903e2d59d7394ee37ef214)). **Live Mainnet 1-Sig Proof (`2026-12-28`):** Burn [`b86a79c7…0d84`](https://stellar.expert/explorer/public/tx/b86a79c7b7c7cd91f898c726f23be8a7043eed26b77ba04da9db19c8727f0d84) (`20 XLM` → `2.1924 USDC`, `1` signature) → Base Mint [`0x200489…32d65`](https://basescan.org/tx/0x200489852559e4363de7771b8ec1924f720951240651e2a19b05de20f5d32d65) → **`0.01528821 NVDAc`** delivered [`0x8ca6f2…e907a`](https://basescan.org/tx/0x8ca6f2628333d366446877f81cd5f1bf1c66cf4c9e3ff48264f3939227ce907a). Uses `use_contract_swap = true` on Mainnet XLM (works with zero USDC trustline and immune to live AMM auth drift), plus `4/4` Circle Iris-confirmed Testnet burns on sandbox [`CC5J…BGIA`](https://stellar.expert/explorer/testnet/contract/CC5JH55BDAF3ZOMUPXQE5I6ENN6DAQGGRB2MIVFGOWUBN537VRCRBGIA). |
| **2. Dedicated Stablecoin & Cross-Chain Swap (`/app/swap`)** | Single-card [`/app/swap`](https://web-mu-rosy-80.vercel.app/app/swap) powered by live Aquarius Soroban quotes [`/api/orbit/bridge-quote`](https://web-mu-rosy-80.vercel.app/api/orbit/bridge-quote?from=stellar&to=base&asset=XLM&amount=100) (`xlmPriceSource: "aquarius-soroban"`), fail-closed slippage floor, and 1-signature Stellar `XLM`/`USDC` ⇄ Base, BSC, Solana, and Stellar SDEX swaps. |
| **3. 1-Click Two-Way Reverse Off-Ramp (`Stock → USDC / XLM`)** | Live Base Mainnet `ParallaxBaseReverseRouter` v2 [`0xEf6A…5cf3`](https://basescan.org/address/0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3) (immutable, zero-admin, pinned KyberSwap, exact approval) · Live Mainnet Sell Tx [`0x26b4d1…72ffea`](https://basescan.org/tx/0x26b4d19d040b43c63a9d206e933331d7ae518935bc636053997dfa850672ffea) → Zero-Popup Stellar `CctpForwarder` Auto-Delivery [`19fb9e26…aa743d`](https://stellar.expert/explorer/public/tx/19fb9e26606b0127a1608f94b52ae8cb4e9c9942988c7523dcbb955c77aa743d) → `XLM` [`9191caed…07ab73`](https://stellar.expert/explorer/public/tx/9191caedad4438ff8b420f8c051824721a5e0397586d873c5f1d9396a507ab73) · Testnet `burn_stock_to_xlm` [`18990a…86058`](https://stellar.expert/explorer/testnet/tx/18990a640f3486ce5c7dc4998a51abb7d141910c3ea5df5dacce6347e7586058). |
| **4. Parallax Agent Multi-Account Batch Payouts (`ParallaxAgentPolicy` v2)** | Streamlined [`/app/orbit`](https://web-mu-rosy-80.vercel.app/app/orbit) ("Tell the Agent to Send to Multiple Accounts at Once") backed by Testnet [`CCFHQJ…R2ZU`](https://stellar.expert/explorer/testnet/contract/CCFHQJU4FPVP4CRYPJIGTOXV25POOSPLUK7REXOX53JFLBTBBT4RR2ZU) · Live Atomic Multi-Account Tx [`a6e4d0…246214`](https://stellar.expert/explorer/testnet/tx/a6e4d0312350452dbd71251f540a36ff7d358a5efc149671d015ecfd2a246214) · Natural-language planner `/api/agent/batch` + CLI `pnpm parallax:cli batch`. |
| **5. Zero-Admin 5-Tx Atomic Batch Router, MCP Server, `llms.txt`, OpenAPI & Auto-Claim** | Testnet Zero-Admin `ParallaxBatchRouter` [`CA2FUX…RLET`](https://stellar.expert/explorer/testnet/contract/CA2FUX2SCMZD4Z525WKAZB2SE3WGIBMO43UHHXHHNUORM2EZXX22RLET) (`3.8 KB` WASM, `5`-tx cap) · Public AI-Agent MCP [`POST /mcp`](https://web-mu-rosy-80.vercel.app/mcp) · [`/llms.txt`](https://web-mu-rosy-80.vercel.app/llms.txt) · [`/api/openapi.json`](https://web-mu-rosy-80.vercel.app/api/openapi.json) · Zero-popup auto-relay & permissionless `CctpForwarder::mint_and_forward` claim at [`/app/claim`](https://web-mu-rosy-80.vercel.app/app/claim). |
| **6. Production UI Refresh & GSAP Motion System** | Cleaned stock detail & Agent pages, removed navbar wallet clutter, moved weighing charts full-width, and added 60fps GSAP (`@gsap/react` + `ScrollTrigger`) motion across Home, Shelf, Stock Detail, Swap, and Agent. |

---

## Honest Status & Scope Attribution

Per the **Full Orbit** judging guidelines (*"If something is unfinished or mocked, say so"*):

- **What is live and proven with real funds on Stellar Mainnet today:** `ParallaxCctpEntry` v2 (`CBI5…IZO3`) + Aquarius pool `CA6PU…CJBE` (**live 1-signature `20 XLM → 0.01528821 NVDAc` purchase** [`b86a79c7…0d84`](https://stellar.expert/explorer/public/tx/b86a79c7b7c7cd91f898c726f23be8a7043eed26b77ba04da9db19c8727f0d84) → [`0x8ca6f2…e907a`](https://basescan.org/tx/0x8ca6f2628333d366446877f81cd5f1bf1c66cf4c9e3ff48264f3939227ce907a)), `ParallaxBaseReverseRouter` v2 (`0xEf6A…5cf3`) with **EIP-5792 v2.0.0** 1-click atomic `[approve + sell]` batching + zero-popup Stellar `CctpForwarder` auto-relay ([`2b79af81…df3f1`](https://stellar.expert/explorer/public/tx/2b79af81d483415e8f3b7381caf72cbb3eed31aa2d12ae794240ef59fc5df3f1)), live Aquarius/KyberSwap/Jupiter/LI.FI quotes, and `/app`, `/app/swap`, `/app/t/[ticker]`, `/app/orbit`, `/app/claim`, and `POST /mcp`.
- **Signature count nuance:** On **Buy**, both `USDC` and `XLM` require **1 single Freighter signature** (and `0` Base popups). On **Sell (Reversal)** to Stellar `USDC` **or** Stellar `XLM`, **0 Freighter popups** are required — the server verifies your signed Base calldata (`PXLM` destination tag) and deposits either native `USDC` or native `XLM` directly into your Stellar wallet ([`d6a1a8a5…9dab`](https://stellar.expert/explorer/public/tx/d6a1a8a535681fb20932f587549b30e47c5968efb6bee78293e644c5ff089dab)). On the Base side, EIP-5792 v2.0.0 smart accounts batch `[approve + sell]` into `1` popup, while non-batching EOA routes fall back to `2` Base txs (`approve` + `sell`).
- **What is Testnet-only / Coming Soon:** Direct 1:1 Stellar-native stock holdings (`ParallaxBook`, `WrapperRegistry`, `ParallaxOracle` v2, `ParallaxDepositRouter`, `ParallaxAgentPolicy` v2, `ParallaxBatchRouter`) run on Stellar Testnet today because regulated native Stellar equity SACs are still rolling out (Stage 3). The npm package `@parallaxtoken/stellar-sdk` has v2 builders merged in workspace `packages/stellar-sdk` (not yet republished to npm above `0.1.0`).

---

## What Parallax Does

Tokenized US equities (`NVDA`, `AAPL`, `TSLA`, `MSFT`, `GOOGL`, `AMZN`, `META`, `SPY`, `QQQ`) trade on **Base**, **Solana**, **Robinhood** and **Binance** (bStocks) at different token units, spreads, and liquidity depths.

- **The Shelf (`/app`):** Lists every stock and the networks it can be bought and sold on, with a filter for each network.
- **1-Signature Buy from Stellar (`/app/t/[ticker]`):** Connect **Freighter** on Stellar Mainnet, pay in **`USDC`** or native **`XLM`** (swapped atomically inside Soroban via Aquarius `CA6PU…CJBE` — works even on wallets with **no Circle USDC trustline**), and confirm **1 single Freighter signature** to burn USDC over Circle CCTP V2 and receive verified tokenized stocks (`NVDAc`, `TSLAc`, `AAPLc`, `MSFTc`, `GOOGLc`, `AMZNc`, `METAc`, `wtSPYM`, `wtQQQM`) straight in your Base Mainnet wallet — or route to Solana, Robinhood Chain and BNB Chain (`bStocks`).
- **Sell to Stellar:** Every listed stock can be sold on its own network for `USDC` or `XLM` on Stellar. Base sells in one contract call through the reverse router; Robinhood, Binance and Solana sell in one transaction that swaps the stock (LI.FI, KyberSwap or Jupiter) and pays the seller's Stellar wallet through NEAR Intents. The Robinhood route has completed a live round trip on Mainnet. Sellers need a little of the network's own coin for gas, so a Robinhood buy delivers about `$0.15` of ETH with the shares when the wallet has too little.
- **Clean Swap (`/app/swap`), Parallax Agent (`/app/orbit`) & Recovery (`/app/claim`):** 1-signature cross-chain stablecoin/XLM swaps, natural-language multi-account agent payouts, and permissionless `/app/claim` settlement & recovery for any Stellar or Base CCTP burn hash.

---

## How It Works

```mermaid
flowchart LR
  U["Stellar Wallet (Freighter · 1 Signature)"] -->|"1. Pay XLM (Aquarius AMM) or USDC + on-chain delivery_recipient"| E["ParallaxCctpEntry v2 (Soroban Protocol 30)"]
  E -->|"2. Atomic Burn via Circle CCTP V2"| C["Circle Iris Attestation & Forwarder"]
  C -->|"3. Mint native USDC on Base (8453)"| S["/api/cctp/settle (reads on-chain delivery_recipient)"]
  S -->|"4. KyberSwap / LI.FI Base Auto-Swap"| W["Real Stock (NVDAc..wtQQQM) in User Wallet"]
```

1. **Live Multi-Venue Quoting (`/api/cctp/quote` & `/api/orbit/bridge-quote`):** Queries live Stellar Mainnet Aquarius (`CA6PU…CJBE`) `estimate_swap` for exact XLM→USDC rates (with SDEX/Pyth fallback and fail-closed client slippage protection), plus KyberSwap Base, Jupiter Solana, LI.FI BSC, and Circle Iris forwarding fees.
2. **1-Signature Stellar `XLM` or `USDC` Entry:** On Mainnet, Freighter signs **one** Soroban transaction:
   - `USDC` → `buy_stock_cross_chain_v2` (stores `delivery_recipient` directly on-chain, zero SEP-53 popup).
   - `XLM` → `buy_stock_cross_chain_with_xlm` (atomically swaps XLM→USDC on pinned Aquarius pool `CA6PU…CJBE` and burns via Circle CCTP V2; automatically uses direct zero-custody `use_contract_swap = false` when the user has a USDC trustline, or `use_contract_swap = true` when they have zero USDC trustline).
   - Legacy v1 (`buy_stock_cross_chain` + SEP-53) remains `100%` intact for backward compatibility.
3. **Automatic Real Stock Delivery (`/api/cctp/settle`):** Once Circle CCTP V2 confirms on Base Mainnet, the settler decodes the cryptographically signed `delivery_recipient` directly from the Stellar transaction envelope (pinned to `CBI5…IZO3`) and swaps USDC into real Base Mainnet stock (`NVDAc`…`wtQQQM`) via KyberSwap (with LI.FI fallback) straight into the user's wallet.

---

## Direct Stock Ownership on Stellar (Coming Soon)

Today, deep tokenized US equity liquidity lives primarily on Base Mainnet, Solana, and BNB Chain. Parallax brings real-world assets to Stellar in three deliberate stages:

- **Stage 1 (Live Mainnet):** Pay `USDC` or `XLM` on Stellar Mainnet in **1 signature** → automatic delivery of real tokenized stocks (`NVDAc`, `TSLAc`, `AAPLc`, `MSFTc`, `GOOGLc`, `AMZNc`, `METAc`, `wtSPYM`, `wtQQQM`) directly into your Base Mainnet wallet via Soroban + Circle CCTP V2, and 1-click reverse off-ramp back to Stellar `USDC`/`XLM`.
- **Stage 2 (Live / Expanding):** Best-share multi-chain execution across Base Mainnet, Solana, Robinhood Chain, and BNB Chain bStocks.
- **Stage 3 (Testnet Live · Mainnet Coming Soon):** Direct ownership of **1:1 Proof-of-Reserve backed US stocks directly inside your Stellar wallet** through Soroban `ParallaxBook`, `WrapperRegistry`, and `ParallaxOracle` v2 (already deployed & verified on Stellar Testnet in [`.deployments/testnet.json`](.deployments/testnet.json)).

---

## How Parallax Differs from Existing Stellar Protocols

| Protocol | Primary Focus | How Parallax Complements & Differs |
| :--- | :--- | :--- |
| **Pods** *(SCF RWA)* | Permissioned Soroban RFQ settlement for allowlisted institutional market makers | Parallax unlocks **public US equity liquidity today** from Stellar Mainnet (`USDC` & `XLM`, 1 signature) into Base Mainnet, Solana, and BSC, normalizing every wrapper into true shares (`Wrappers quote. Shares decide.`). |
| **DeFindex** *(SCF DeFi)* | Composable SEP-56 automated yield vault strategies | Parallax focuses on **cross-issuer tokenized-stock execution & share-floor protection** (not yield vaults) and ships a public TypeScript SDK (`@parallaxtoken/stellar-sdk`) + MCP server (`POST /mcp`). |
| **Raw Circle CCTP V2** | Base USDC burn/mint transport across chains | Raw CCTP only bridges USDC and requires a Circle USDC trustline; Parallax adds **1-signature atomic Aquarius `XLM → USDC → CCTP V2` (even with 0 USDC trustline), on-chain `delivery_recipient` stock auto-delivery, 1-click Base→Stellar reverse off-ramp, 10-stroop canonical rounding, and `/app/claim` recovery**. |

---

## SDK Integration

Install the public TypeScript SDK ([`@parallaxtoken/stellar-sdk`](https://www.npmjs.com/package/@parallaxtoken/stellar-sdk), latest v2 builders in [`packages/stellar-sdk`](packages/stellar-sdk/README.md)):

```bash
npm install @parallaxtoken/stellar-sdk
```

- `ParallaxCctpClient` — prepares `buy_stock_cross_chain_v2` (1-sig USDC), `buy_stock_cross_chain_with_xlm` (1-sig dual-mode Aquarius XLM), and legacy v1 `buy_stock_cross_chain` Soroban transactions
- `estimateAquariusXlmToUsdc` — read-only Soroban RPC simulation helper for live Mainnet Aquarius `CA6PU…CJBE` quotes
- `ParallaxRouterClient`, `ParallaxBookClient`, `WrapperRegistryClient` — standing order book, reverse off-ramp, and on-chain share multiplier clients
- `Sep10Client` & `Sep38Client` — Stellar SEP-10 WebAuth and SEP-38 RFQ helpers

---

## How to run

> **Live demo (no setup required):** [https://web-mu-rosy-80.vercel.app](https://web-mu-rosy-80.vercel.app)  
> **Environment variables (no secrets required to run locally):** All pages, live quotes, Aquarius pricing, oracle guard, Parallax Agent planner, and `/mcp` run with **zero environment variables**. Optional server-only settlement/relayer variables are documented without secrets in [`.env.example`](.env.example) and [`AGENTS.md`](AGENTS.md#environment-variables-no-secrets-committed).

```bash
# 1. Install workspace dependencies (Node 20+, pnpm 9+)
pnpm install

# 2. Start the web app locally (one command — opens http://localhost:3000)
pnpm dev

# 3. Run the automated judge verification suite (manifests, live Mainnet proofs, APIs, MCP, WASM <= 128 KB)
pnpm verify:judge

# 4. Run all TypeScript SDK (99 tests), CCTP envelope parser (8 tests), typecheck & claims checks
pnpm --filter @parallaxtoken/stellar-sdk build
pnpm --filter @parallaxtoken/stellar-sdk test
pnpm exec tsx --test apps/web/lib/__tests__/cctpEnvelope.test.ts
pnpm --filter @parallax/web typecheck
pnpm exec tsx scripts/check_claims.ts

# 5. Build & test Stellar Protocol 30 ("Bell") Soroban contracts (19 Rust unit tests, stellar-cli 30.0.1)
cd contracts/soroban
cargo test --workspace
stellar contract build --package parallax-cctp-entry --optimize
```

---

## Repository Map

```text
apps/
  web/                Next.js 15 app (Home, Shelf, Stock Buy, /app/swap, /app/orbit Agent, /app/claim, /mcp, APIs)
contracts/
  soroban/crates/     Soroban Protocol 30 Rust contracts (cctp-entry v2, book, registry, router, oracle, deposit-router, agent-policy, batch-router, mock-aquarius-pool, mock-cctp, types)
  src/                EVM Solidity contracts (ParallaxBaseReverseRouter.sol, ParallaxCctpReceiver.sol, ParallaxBook.sol, WrapperRegistry.sol)
  solana/             Optional Anchor CCTP forwarder scaffold
packages/
  stellar-sdk/        @parallaxtoken/stellar-sdk TypeScript SDK & CLI (integrated into apps/web)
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
