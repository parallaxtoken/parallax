<p align="center">
  <img src="docs/media/parallax-banner.svg" width="100%" alt="Parallax: buy and sell US stocks from a Stellar wallet, on any chain" />
</p>

<p align="center">
  <a href="https://web-mu-rosy-80.vercel.app"><img alt="Live App" src="https://img.shields.io/badge/Live%20App-Vercel%20Mainnet-00B07A?style=for-the-badge"></a>
  <a href="#demo-video"><img alt="Demo Video" src="https://img.shields.io/badge/Demo%20Video-1080p%20Walkthrough-16130E?style=for-the-badge"></a>
  <a href="STELLAR.md"><img alt="Stellar Smart Contracts" src="https://img.shields.io/badge/Stellar-Protocol%2030%20Bell-7D00FF?style=for-the-badge&logo=stellar"></a>
  <a href="https://www.npmjs.com/package/@parallaxtoken/stellar-sdk"><img alt="npm SDK" src="https://img.shields.io/badge/npm-@parallaxtoken%2Fstellar--sdk-CB3837?style=for-the-badge&logo=npm"></a>
  <a href="https://github.com/parallaxtoken/parallax/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/parallaxtoken/parallax/ci.yml?style=for-the-badge&label=CI"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-16130E?style=for-the-badge"></a>
</p>

<h3 align="center">Buy and sell US stocks from a Stellar wallet, in one signature.</h3>

<p align="center">
  <a href="https://web-mu-rosy-80.vercel.app"><b>Open the app</b></a> ·
  <a href="#features">Features</a> ·
  <a href="#parallax-agent">Agent</a> ·
  <a href="#proof-on-chain">Proof</a> ·
  <a href="#demo-video">Demo</a> ·
  <a href="#how-to-run">Run it</a>
</p>

Parallax lets anyone with a Stellar wallet buy tokenized US stocks (`NVDA`, `AAPL`, `TSLA`, `MSFT`, `GOOGL`, `AMZN`, `META`, `SPY`, `QQQ`) with **USDC or XLM**, and sell them back to Stellar. Soroban contracts on Stellar send the money through **Circle CCTP V2** to the network where the stock trades, and the stock lands in your wallet there.

---

## Demo video

<p align="center">
  <a href="docs/media/parallax-demo-1080p.mp4"><img src="docs/media/parallax-demo.webp" width="100%" alt="Parallax walkthrough: the Shelf, a one-signature buy, a sell back to Stellar, swap and the agent" /></a>
  <br /><sub><a href="docs/media/parallax-demo-1080p.mp4">Watch in full HD with sound</a></sub>
</p>

---

## Features

| | What it does | Where |
| :--- | :--- | :--- |
| **Buy** | Pay USDC or XLM from Freighter with one signature. XLM is swapped to USDC inside the contract, so no USDC trustline is needed. | [`/app/t/NVDA`](https://web-mu-rosy-80.vercel.app/app/t/NVDA) |
| **Sell** | Sell on the stock's network and get USDC or XLM back in your Stellar wallet, with no Stellar signature. | Same page |
| **Four networks** | Base, Solana, Robinhood Chain and BNB Chain. Your chosen network carries across the app. | [The Shelf](https://web-mu-rosy-80.vercel.app/app) |
| **Pay a share of your balance** | Buy or sell with a fixed amount or a share of the wallet, such as half or all. | Buy and sell forms |
| **Swap** | USDC and XLM between Stellar and other networks. | [`/app/swap`](https://web-mu-rosy-80.vercel.app/app/swap) |
| **Parallax Agent** *(Testnet)* | Let an AI agent or a schedule buy stocks for you, inside rules a contract enforces. | [Below](#parallax-agent) |
| **Recover a transfer** | Finish any Stellar or Base CCTP transfer from its hash. | [`/app/claim`](https://web-mu-rosy-80.vercel.app/app/claim) |
| **For builders** | TypeScript SDK, an MCP server for AI agents, an OpenAPI spec and `llms.txt`. | [SDK and MCP](#sdk-and-mcp) |

---

## Parallax Agent

<p align="center">
  <img src="docs/media/parallax-agent-flow.svg" width="100%" alt="How Parallax Agent works: the owner sets rules, an AI agent or plan asks, the Agent Vault checks every order and buys through Circle CCTP V2, and the stock arrives in the owner's wallet" />
</p>

An owner lets an AI agent, or an auto-invest plan, buy stocks for them. **The USDC stays in the owner's own Stellar wallet (`G…`).** The owner gives the **Agent Vault** contract (`ParallaxAgentVault`, Soroban) a USDC spending limit, and each order pulls exactly its amount from the owner's wallet and spends it in the same transaction. The contract holds no USDC between transactions. The contract enforces the owner's rules on every order:

- largest order, daily cap and orders per day;
- allowed stocks and the highest price per share for each;
- highest total fee and highest Circle forwarding fee, and the delivery wallet and network;
- orders above an amount wait for the owner to approve them;
- auto-invest plans that anyone can trigger when due, with no catch-up;
- expiry, instant revoke, and a spending limit the owner can lower to zero at any time.

The vault buys through the same live `buy_stock_cross_chain_v2` function as every other buyer and authorises only that one order's transfers. Agents use it through the MCP tools below or the SDK's `ParallaxAgentVaultClient`. Design and roadmap: [`docs/AGENT_UPGRADE.md`](docs/AGENT_UPGRADE.md).

**Tested on Stellar Testnet** (`2027-01-02`) with Circle's real Testnet bridge to Base Sepolia. Vault [`CBKHXS…AMUK`](https://stellar.expert/explorer/testnet/contract/CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK):

| Test | Stellar | Delivered on Base Sepolia |
| :--- | :--- | :--- |
| Owner sets a USDC spending limit on their own wallet | [`641368c9…b20c`](https://stellar.expert/explorer/testnet/tx/641368c960de7bff5c38be6410e4dad31439d83df83a107ffbb8ea148c8eb20c) | — |
| Agent buys with only its own signature, paying Circle's live fee | [`e75c9844…09d5`](https://stellar.expert/explorer/testnet/tx/e75c9844a82c3fcdfea9cd1df094a61e2d978135f1a072ab4ff15c8e1da409d5) | [`0x274e5b66…06b9`](https://sepolia.basescan.org/tx/0x274e5b664c25f4159286b185cbe6029205e6a5989f67bb1c593e93a3c38e06b9) |
| Large order waits, then the owner approves it | [`20fcdee3…d740`](https://stellar.expert/explorer/testnet/tx/20fcdee3a5d665c40ec8e621c4934a6988bed758425c0bfbca43ba751050d740) → [`974b1267…7729`](https://stellar.expert/explorer/testnet/tx/974b1267f604fb186bbd5b8efb0c102e1a043751d8312f324ad9466c8bb27729) | [`0xd9ef2d1e…f5d5`](https://sepolia.basescan.org/tx/0xd9ef2d1e88a4191b281061a14c1613e067e5e24fa605daa185246323dca3f5d5) |
| Weekly plan run by a key that is not the owner | [`c493ac76…eda5`](https://stellar.expert/explorer/testnet/tx/c493ac767d01f4c488aba7a21aeb12f25a650cec71d341e749a650ad7b8deda5) | [`0xf2501692…0ac7`](https://sepolia.basescan.org/tx/0xf250169211a49c99753ddbbb856c2c0510aa97a477fddf837979a5666ffb0ac7) |

Orders above the remaining limit, fees above the owner's ceiling, stocks off the list and plans run before they were due were all refused. The owner's wallet went down by exactly what the orders spent, and the contract held zero USDC throughout. Earlier test runs, including the one that found a fixed forwarding fee goes stale, are in [`EVIDENCE.md`](EVIDENCE.md). The vault is not on Mainnet yet.

The older Testnet `ParallaxAgentPolicy` still powers multi-account payouts at [`/app/orbit`](https://web-mu-rosy-80.vercel.app/app/orbit).

### How Parallax differs

Several Stellar projects let an owner cap what an AI agent can spend. Parallax is specific in what the spending buys and where the money sits:

| | Parallax |
| :--- | :--- |
| **What an order buys** | A real US stock, delivered on Base, Solana, Robinhood Chain or BNB Chain. The stock buy path is live on Stellar Mainnet ([proof](#proof-on-chain)); the Agent Vault that drives it is on Testnet. |
| **Where the USDC sits** | In the owner's own `G…` wallet. The vault holds a spending limit, pulls exactly one order's amount and spends it in the same transaction. It holds zero USDC between transactions, checked by a randomized test over random order sequences. |
| **How it leaves Stellar** | Circle CCTP V2 burn and mint through the same `buy_stock_cross_chain_v2` function every buyer uses. No wrapped tokens, no bridge of our own. |
| **What the agent can change** | Nothing. Caps, stocks, price ceilings, fee ceilings, delivery wallet and network are set by the owner's signature. Tests check the exact signature each call needs and that a stranger's or the agent's signature is refused. |
| **How it is checked** | Exact-signature and event tests on every admin function, randomized tests on fee and rounding math, fuzzing and mutation testing in CI, Clippy with warnings as errors, and build attestations for each Wasm. The attack-by-attack map is in [`THREAT_MODEL.md`](THREAT_MODEL.md). |

---

## Proof on-chain

Every Mainnet contract and live trade is listed with links in [`EVIDENCE.md`](EVIDENCE.md) and [`.deployments/mainnet.json`](.deployments/mainnet.json). The main ones:

| What | Network | Proof |
| :--- | :--- | :--- |
| **Stellar entry contract** (`ParallaxCctpEntry` v2) | Stellar Mainnet | [`CBI5TAWZE6…IZO3`](https://stellar.expert/explorer/public/contract/CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3) · Upload [`44846e5a…3381`](https://stellar.expert/explorer/public/tx/44846e5a6eab470670874285e2aa9c3f9d4eb0efa5d06fc74bd3bc70e9fe3381) · Upgrade [`112ba8bf…1642`](https://stellar.expert/explorer/public/tx/112ba8bf6adc997001a13bc17c78187ff5073118ad287b62c5e7ea1ed5061642) · WASM `771438cc…1d45` (`27.6 KB`) |
| **Buy with XLM, one signature** (`2026-12-28`) | Stellar Mainnet | [`b86a79c7…0d84`](https://stellar.expert/explorer/public/tx/b86a79c7b7c7cd91f898c726f23be8a7043eed26b77ba04da9db19c8727f0d84) (Ledger `66234932`, `1` Freighter signature, `0.00436 XLM` gas, on-chain `delivery_recipient`) |
| **Stock delivered on Base** (`NVDAc`) | Base Mainnet (`8453`) | Mint [`0x200489…32d65`](https://basescan.org/tx/0x200489852559e4363de7771b8ec1924f720951240651e2a19b05de20f5d32d65) → Auto-Swap [`0x8ca6f2…e907a`](https://basescan.org/tx/0x8ca6f2628333d366446877f81cd5f1bf1c66cf4c9e3ff48264f3939227ce907a) (**`0.01528821 NVDAc`** into `0x7BA4…F4B1`) |
| **Sell back to Stellar, no Stellar signature** | Base → Stellar | Sell [`0xb7424e…4079`](https://basescan.org/tx/0xb7424ecdc0bc24b59df891453a4663ebd0b696202e03530bc9bb42e941364079) → Auto `CctpForwarder` [`b240d17c…3892`](https://stellar.expert/explorer/public/tx/b240d17cd86c4f59de264e420e8991d383d9ea6aef9a676678a0b657846b3892) → **Zero-Popup Direct `24.3015 XLM` Deposit** [`d6a1a8a5…9dab`](https://stellar.expert/explorer/public/tx/d6a1a8a535681fb20932f587549b30e47c5968efb6bee78293e644c5ff089dab) (`0` Freighter clicks!) |
| **Robinhood Chain round trip** (`AAPL`, `2027-01-01`) | Stellar ↔ Robinhood | Buy [`fee993ec…3ea9`](https://stellar.expert/explorer/public/tx/fee993ec307f9ba6d17f0b5bcd405b21929639c63c24cd015a42f7d4b4463ea9) → `0.00615195 AAPL` delivered [`0x6ae16a…70e8`](https://robinhoodchain.blockscout.com/tx/0x6ae16a7f815fb4faab5194bb702edb597ef5f3c2c080d60f91c56725e91270e8) → Sell [`0xb2480a…636f`](https://robinhoodchain.blockscout.com/tx/0xb2480a0d19df40db956e92ea8ca9626c24f20c7a44ada904cedcaed85529636f) → `16.7403669 XLM` paid [`889e496e…91e3`](https://stellar.expert/explorer/public/tx/889e496e89cdb2c24a510b8356ec8c1ebdc5c646a8e0f0c3c2b27534017f91e3) ([every step](EVIDENCE.md)) |
| **Base reverse router** (`ParallaxBaseReverseRouter` v2) | Base Mainnet (`8453`) | [`0xEf6A…5cf3`](https://basescan.org/address/0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3) (Deploy Tx [`0x1bd8…cb8d`](https://basescan.org/tx/0x1bd82814b1d7938479a957283f31d0bfb7a161c53e934798783e7588dab0cb8d), pinned `0x6131…37b5`, `CctpForwarder` enforced on-chain) |
| **TypeScript SDK** | npm / Workspace | [`@parallaxtoken/stellar-sdk`](https://www.npmjs.com/package/@parallaxtoken/stellar-sdk) (`106/106` tests passing on workspace `main`) |

---

## How it works

```mermaid
flowchart LR
  U["Stellar Wallet (Freighter · 1 Signature)"] -->|"1. Pay XLM (Aquarius AMM) or USDC + on-chain delivery_recipient"| E["ParallaxCctpEntry v2 (Soroban Protocol 30)"]
  E -->|"2. Atomic Burn via Circle CCTP V2"| C["Circle Iris Attestation & Forwarder"]
  C -->|"3. Mint native USDC on Base (8453)"| S["/api/cctp/settle (reads on-chain delivery_recipient)"]
  S -->|"4. KyberSwap / LI.FI Base Auto-Swap"| W["Real Stock (NVDAc..wtQQQM) in User Wallet"]
```

1. **Quote.** Live prices from Aquarius on Stellar, KyberSwap on Base, Jupiter on Solana, LI.FI on BNB Chain, and Circle's forwarding fee.
2. **One signature on Stellar.** `buy_stock_cross_chain_v2` burns USDC through Circle CCTP V2 and stores the delivery wallet on-chain. With XLM, `buy_stock_cross_chain_with_xlm` swaps on Aquarius first, in the same transaction.
3. **Delivery.** When Circle mints USDC on the destination network, the settler reads the delivery wallet from the Stellar transaction and swaps the USDC into the stock for that wallet.
4. **Sell.** The stock is sold on its network and the proceeds come back to Stellar as USDC or XLM, through Circle or NEAR Intents.

### Status, honestly

- **Live on Mainnet:** buying and selling through the contracts above, the Shelf, swap, claim and the MCP server.
- **Custody:** stock delivery passes through a Parallax settler wallet, and the Stellar entry contract has a single admin key. Both are planned to change ([`SECURITY.md`](SECURITY.md)).
- **Testnet only:** the Agent Vault and its MCP tools, and owning stocks directly on Stellar (`ParallaxBook`, `WrapperRegistry`, `ParallaxOracle` v2), which waits for regulated stock tokens on Stellar.
- The npm SDK is at `0.1.0`; newer builders are in [`packages/stellar-sdk`](packages/stellar-sdk/README.md) and not yet published.

---

## SDK and MCP

Install the public TypeScript SDK ([`@parallaxtoken/stellar-sdk`](https://www.npmjs.com/package/@parallaxtoken/stellar-sdk), latest v2 builders in [`packages/stellar-sdk`](packages/stellar-sdk/README.md)):

```bash
npm install @parallaxtoken/stellar-sdk
```

- `ParallaxCctpClient` — prepares `buy_stock_cross_chain_v2` (1-sig USDC), `buy_stock_cross_chain_with_xlm` (1-sig dual-mode Aquarius XLM), and legacy v1 `buy_stock_cross_chain` Soroban transactions
- `estimateAquariusXlmToUsdc` — read-only Soroban RPC simulation helper for live Mainnet Aquarius `CA6PU…CJBE` quotes
- `ParallaxRouterClient`, `ParallaxBookClient`, `WrapperRegistryClient` — standing order book, reverse off-ramp, and on-chain share multiplier clients
- `ParallaxAgentVaultClient` — the Parallax Agent: spending limit, mandates, plans, agent orders, dry runs and reads, plus `fetchCircleForwardFee` and `evmRecipient32`
- `Sep10Client` & `Sep38Client` — Stellar SEP-10 WebAuth and SEP-38 RFQ helpers

- **MCP server:** `POST https://web-mu-rosy-80.vercel.app/mcp` (`list_markets`, `quote_stock_buy`, `quote_stock_sell`, `check_oracle_guard`, `plan_agent_batch`, `track_transfer`, and the agent tools `get_mandate`, `list_agent_orders`, `simulate_agent_order`, `build_agent_order`). The MCP server holds no keys: `build_agent_order` returns an unsigned transaction that the agent signs with its own key.
- **Agent card:** [`/api/agent-card`](https://web-mu-rosy-80.vercel.app/api/agent-card) · **OpenAPI:** [`/api/openapi.json`](https://web-mu-rosy-80.vercel.app/api/openapi.json) · **llms.txt:** [`/llms.txt`](https://web-mu-rosy-80.vercel.app/llms.txt)

---

## How to run

No environment variables are needed to run the app locally. Optional server settings are described, without secrets, in [`.env.example`](.env.example) and [`AGENTS.md`](AGENTS.md#environment-variables-no-secrets-committed).

```bash
# 1. Install workspace dependencies (Node 20+, pnpm 9+)
pnpm install

# 2. Start the web app locally (one command — opens http://localhost:3000)
pnpm dev

# 3. Run the automated judge verification suite (manifests, live Mainnet proofs, APIs, MCP, WASM <= 128 KB)
pnpm verify:judge

# 4. SDK tests, CCTP envelope parser tests, typecheck and claims check
pnpm --filter @parallaxtoken/stellar-sdk build
pnpm --filter @parallaxtoken/stellar-sdk test
pnpm exec tsx --test apps/web/lib/__tests__/cctpEnvelope.test.ts
pnpm --filter @parallax/web typecheck
pnpm exec tsx scripts/check_claims.ts

# 5. Build & test Stellar Protocol 30 ("Bell") Soroban contracts (stellar-cli 30.0.1)
cd contracts/soroban
cargo test --workspace
stellar contract build --package parallax-cctp-entry --optimize
```

---

## Architecture

The whole system, contract by contract, is in [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## Repository Map

```text
apps/
  web/                Next.js 15 app (Home, Shelf, Stock Buy, /app/swap, /app/orbit Agent, /app/claim, /mcp, APIs)
contracts/
  soroban/crates/     Soroban Protocol 30 Rust contracts (cctp-entry v2, agent-vault, book, registry, router, oracle, deposit-router, agent-policy, batch-router, mock-aquarius-pool, mock-cctp, types)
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
