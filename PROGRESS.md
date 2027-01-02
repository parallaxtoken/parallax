# PROGRESS

Organization: Parallax Protocol. Lead Maintainer: warlock-netizen.

## Session 2, 2026-10-10

### Done
- Phase 2 mechanism: kernel (property tests), registry (75 wrappers, 51 tickers from evidence plus catalogue), typed
  Binance client with degraded states, `WrapperRegistry` and `ParallaxBook` (buy and sell), fork break suite and
  invariant suite, offline verifier CLI.
- Contracts deployed and verified on BSC mainnet (`EVIDENCE.md`).
- Phase 3 agent: keeper with intent-before-effect journal, typed refusals, recorder, Telegram notifier, status
  endpoint; ERC-8004 identity; ERC-8183 certificate job at price zero; x402 certificate endpoint.
- Mainnet autonomy run: two buys and one sell filled by the keeper while the owner wallet was untouched and New
  York was closed; a deliberate refusal reverted on-chain with `ShareFloor`; one cancel. Verifier PASS on each fill.
- Phase 4 product: landing, shelf, ticker with weighing chart and trade panel, standing orders with ledger diary,
  holdings in shares, keeper page, proof, verify; MCP server and A2A card; market-clock night edition.
- Phase 4b additions: sell orders, typed refusals, Telegram, claims ledger, autonomy proof.
- Phase 5 proof: discovery, counterfactual with random control, calibration, break suite, manifest, claims check.
- Phase 6 QA: Playwright matrix over nine viewports and eight pages against the deployment; axe; no horizontal scroll.
- Web deployed (Vercel, Singapore region).

### Open, and why
- Paid certificates settle through B402, but the pay-to address from onboarding is the owner wallet, not the keeper.
- ERC-8183 job settlement: seven day dispute window; state is Submitted.
- Keeper hosting: runs on Render (Singapore, free plan) with a self-ping and a scheduled keepalive workflow; the web app reads its live status.
- Supabase tables: apply `services/keeper/schema.sql` in the project SQL editor so the recorder can write.
- Demo video: https://youtu.be/mghSQgCVnVo?si=dZ-BasdhM_vbtvNX

### Blockers
None that stop the build. The items above need an account action by the owner.

### Second round
- Independent equity reference with `REFERENCE_DISAGREE`, fail closed (packages/independent, kernel, keeper, planner, ticker page).
- Agentic Wallet: a certificate paid over x402 and an order placed and cancelled through baw.
- Agent Studio: `bag` scaffold, ERC-8004 #370049 linked, A2A endpoint on the Render agent card.
- API depth: gas-limit, transaction-detail, top-liquidity, address portfolio, broadcast.
- Whole-universe catalogue on the Shelf; live counters on the landing page and README.
- Open: the Supabase `detail` column migration; the owner approves which proposed orders to place; the repository About text.

## Session 3, 2026-12-05 (Stellar Soroban v27, Live Cross-Chain APIs & Unified Shelf UI)

### Deployed & Live
- **Vercel Production (`sin1`, Node 22.x):** `https://web-mu-rosy-80.vercel.app`
  - Unified 3-item navigation (`Home`, `Shelf`, `Docs`), Dark/Light theme toggle, unified Stellar Wallet Connect (`StellarWalletProvider` + Freighter + 1-click Instant Testnet Wallet), clean Shelf rows with `Buy` CTAs, embedded Cross-Chain Buy inside `/app/t/[ticker]` (removed separate `/app/bridge` nav and EVM Multi-Chain tab), and in-app `/docs` overview.
  - Instant 0ms live reactive pricing when toggling `USDC`/`XLM` or editing spend amount, reading real on-chain `usdc_out` from `ParallaxRouter.swap_asset_to_usdc`.
- **Official `@parallaxtoken/stellar-sdk` Published & Integrated:** Published live on npm (`@parallaxtoken/stellar-sdk@0.1.0`), added `ParallaxCctpClient` and `ParallaxRouterClient` (92/92 tests passing), and wired directly into `apps/web/components/CrossChainBuyClient.tsx`.
- **Stellar Testnet Soroban v27 (6/6 contracts deployed — `.deployments/testnet.json`):** `ParallaxBook`, `WrapperRegistry`, `ParallaxRouter`, `ParallaxOracle`, `ParallaxCctpEntry`, `MockCctpMessenger`.
- **Dedicated Supabase Postgres (`ap-southeast-1`):** `ewydshkdltafpfsmcvky.supabase.co` with 5 RLS tables migrated (`quotes`, `keeper_actions`, `orders_cache`, `sessions`, `cctp_transfers`).
- **Convex Cloud Production:** `dazzling-boar-933.convex.cloud` running `irisBudget` serializable rate-limiter and `cctpTransfers` log.
- **Live Authenticated External APIs (`HTTP 200` on Vercel `sin1`):** Circle Iris (`/api/circle-health`), Jupiter Solana Mainnet (9 flagship xStocks), LI.FI (Base→BSC bStocks), Binance Web3 (21 chains via `/api/binance/chains`), CoinGecko/Pyth XLM.
- **Stellar Mainnet Soroban v27 (LIVE):** `ParallaxCctpEntry` (`CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3`, wired to live Circle Mainnet CCTP V2 `CAE2G5Z7...NFTXL` with Solana/Base/Arbitrum/X Layer domains enabled) and `ParallaxRouter` (`CDAB7RYZNXUPLWCHVRJW6SC3EGH4NR6PSU2IZSEOUEEIFKQ5CYDUS3M6`) deployed & quote-verified on Stellar Mainnet (`56.51 XLM` spent).
- **Base Mainnet CCTP Receiver (LIVE — `chainId 8453`):** `WrapperRegistry` (`0x10fB97e94f31659c706848e70600cfC73CcF2D89`, tx `0xce1e5ddb...`) and `ParallaxCctpReceiver` (`0x341C73CbD8703F57394c62882F490265392d55eF`, tx `0x943d1d46...`) deployed & verified on-chain (LI.FI Diamond + Uniswap SwapRouter02 allowlisted; total gas `0.0000102 ETH`).
- **Verification:** `620/620` protocol hygiene checks + `92/92` SDK tests + `4/4` Foundry Base CCTP tests + `0` TypeScript errors.

### Remaining Phase 3 Roadmap (Post-Full-Orbit)
- **Phase 3 Native & 1:1 Pegged Stocks on Stellar Mainnet:** Deploy `ParallaxBook`, `WrapperRegistry`, `ParallaxOracle` v2, `ParallaxAgentPolicy` v2, and `ParallaxBatchRouter` from Stellar Testnet to Mainnet once regulated Stellar-native equity SACs launch.
- **Optional Solana Server Auto-Settler Funding:** Fund Solana settler (`UQQo9…`) with SOL if server-sponsored Solana xStocks CPI auto-swap is desired (today Solana uses direct Circle CCTP USDC ATA delivery + 1-click client Jupiter swap).
- **Custom Production Domain:** Attach custom domain to Vercel project `web` (`https://web-mu-rosy-80.vercel.app`).

## Session 4, 2026-12-14 – 2026-12-28 (Stellar Hacks: Full Orbit — Protocol 30, 1-Signature Mainnet XLM/USDC & Zero-Popup Direct Return)

### Deployed & Verified Live on Mainnet & Testnet
- **1-Signature Stellar Mainnet Execution (`ParallaxCctpEntry` v2, Protocol 30 / `soroban-sdk 30.0.0`):**
  - Upgraded live Mainnet `CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3` in-place (`112ba8bf…1642`, WASM `771438cc…1d45`, `27.6 KB`, 16 exports) and wired it to pinned Mainnet Aquarius XLM/USDC pool `CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE` (`34a58cba…f214`).
  - Eliminated off-chain SEP-53 signature popups on Mainnet by committing `delivery_recipient: BytesN<32>` directly inside `buy_stock_cross_chain_v2` and `buy_stock_cross_chain_with_xlm`.
  - Uses contract-intermediated atomic Aquarius XLM→USDC swap + Circle CCTP V2 burn (`use_contract_swap = true`) on Mainnet XLM so brand-new 0-USDC-trustline wallets work out of the box and live AMM reserve shifts between Freighter simulation and ledger inclusion never cause Soroban `Unauthorized` auth drift.
- **1-Click Reverse Off-Ramp & Zero-Popup Direct Stellar `XLM` / `USDC` Deposit:**
  - Deployed immutable, zero-admin `ParallaxBaseReverseRouter` v2 (`0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3`) on Base Mainnet (`8453`) with pinned KyberSwap router (`0x6131…37b5`) and Circle `CctpForwarder` (`CBZL2…DF5T`) validation.
  - Added EIP-5792 v2.0.0 (`atomicRequired: true`) 1-click `[approve + sell]` batching and user-signed `PXLM` destination tags so the Stellar relayer (`GBK7…D2XF`) automatically mints Circle `CctpForwarder` and deposits **either native `USDC` or native `XLM` directly into the user's Stellar wallet with 0 Freighter clicks** (crash-recoverable & reserve-aware).
  - **Live Mainnet Proof (`2m 25s` end-to-end, `2026-12-28`):** 1-sig Buy `b301194d…3bdc` → Base Mint `0x49404a…2d5e` → Reverse Sell `0xb7424e…4079` → Auto `CctpForwarder` `b240d17c…3892` → Direct `24.3015306 XLM` Deposit `d6a1a8a5…9dab` (plus full `NVDAc` delivery proof `b86a79c7…0d84` → `0x8ca6f2…e907a`).
- **Clean Swap (`/app/swap`), Parallax Agent (`/app/orbit`), MCP & UI Refresh:**
  - Shipped `/app/swap`, streamlined Parallax Agent multi-account payouts (`ParallaxAgentPolicy` v2 `CCFHQJ…R2ZU` on Testnet, atomic tx `a6e4d0…246214`), zero-admin 5-tx `ParallaxBatchRouter` (`CA2FUX…RLET`), stateless `POST /mcp` + `/llms.txt` + `/api/openapi.json`, and 60fps GSAP motion system.
- **1080p Product Demo Video:** Added `48s` 1920×1080 @ 30fps animated product walkthrough (`docs/media/parallax-demo-1080p.mp4`) plus autoplaying inline animated WebP (`docs/media/parallax-demo.webp`) embedded directly in `README.md`.
- **Tier 1 & Tier 2 Hardening & Trustless V3 Contracts (`2026-12-28`):**
  - Fixed `ShelfTable` 7-column `Depth` alignment bug and replaced illiquid raw broken-quote values with clean `thin pool · excluded` badges; added non-custodial tokenized-equity disclosures across Buy & Sell panels.
  - Added 1-click **Coinbase Passkey Smart Wallet** auto-fill inside the Buy card (removes two-wallet friction for Stellar-only users and unlocks EIP-5792 atomic Sell), live `wallet_getCapabilities` EIP-5792 auto-detection in `ReverseStockSellClient`, and live relayer/escrow health monitoring on `/app/claim`.
  - Wired full 1-signature CCTP V2 execution for cross-chain Base stock legs right inside **Parallax Agent** (`/app/orbit`) so every planned leg is executable.
  - Upgraded Base auto-settler (`apps/web/lib/server/settler.ts`) to parallel multi-venue best-shares racing (**KyberSwap vs. LI.FI**, selecting strictly higher allowlisted output).
  - Built and tested **trustless V3 zero-relayer contracts** (ready for Mainnet activation): EVM `ParallaxCctpHookReceiver.sol` (`5/5` Foundry tests proving atomic Circle CCTP V2 `receiveMessage` → `ParallaxCctpReceiver` share-floor escrow → permissionless solver fill / self-custodial `claimRefund`) and Soroban Protocol 30 `parallax-xlm-receiver` (`4/4` Rust tests, `13.1 KB` `wasm32v1-none`, permissionless Circle `CctpForwarder` → Aquarius `USDC → XLM` direct payout).
- **Verification:** `23/23` Soroban Rust tests + `99/99` `@parallaxtoken/stellar-sdk` tests + `13/13` web lib tests (`8/8` CCTP envelope + `5/5` EIP-5792) + `7/7` Foundry CCTP receiver/hook tests + `0` TypeScript errors + GitHub Actions CI green.

## Session 5, 2027-01-01 (Robinhood Chain 4663 + ERC-8056 Stock Tokens — Phases 1, 2 & 3)

### Implemented & Verified
- **Phase 1 — Robinhood as 4th Shelf & Weighing Issuer:**
  - Added `@parallax/registry` Chain `4663` spec, 9 verified flagship ERC-8056 Stock Token contracts (`NVDA`, `TSLA`, `GOOGL`, `QQQ`, `AAPL`, `MSFT`, `SPY`, `AMZN`, `META`), `ERC8056_ABI` (`uiMultiplier()`, `balanceOfUI()`, `newUIMultiplier()`), and `CHAINLINK_FEED_ABI`.
  - Built live cached RHJ REST client (`apps/web/lib/server/robinhood.ts`) consuming `GET /rhj/assets` (216 active Chain `4663` Stock Tokens), `/rhj/prices/{symbol}` (15s cache, raw vs. token bid/ask, `isTradingHalt`), and `/rhj/corporate-actions` (1h cache, splits/dividends).
  - Integrated Robinhood (`RHJ · Chain 4663`) into `/app` Shelf, `ShelfTable` share-weighing comparison, `/app/t/[ticker]` ERC-8056 & corporate actions panel, and public `/api/robinhood/assets` endpoint.
- **Phase 2 — Robinhood Chain (`4663`) Cross-Chain Execution:**
  - Added `robinhoodChain` (`chainId: 4663`, `https://rpc.mainnet.chain.robinhood.com`, Blockscout explorer, Multicall3) to `wagmi.ts`.
  - Wired live `Stellar XLM/USDC → Circle CCTP V2 → Base → LI.FI Intents (~6s) → Robinhood Chain (4663)` quoting (`/api/cctp/quote`), destination card (`CrossChainBuyClient`), allowlisted settler routing (`settler.ts`, `routeMode = 3` on live `CBI5…IZO3`), and live ERC-8056 `balanceOfUI()` holdings reading (`ReverseStockSellClient`).
- **Phase 3 — Regional Geo-Guard, Robinhood Connect & RHJ Disclosures:**
  - Added `/api/region` using Vercel's free `x-vercel-ip-country` header to differentiate globally viewable underlying equity benchmarks from restricted Stock Token execution (`US`, `GB`, `CA`, `CH`, `AE`, sanctioned regions per RHJ Reg S / FSMA Section 21) with view-only fallback and `docs.robinhood.com/rhj` prospectus links.
  - Added production-ready Robinhood Connect helper (`apps/web/lib/robinhoodConnect.ts` + `.env.example` `NEXT_PUBLIC_ROBINHOOD_CONNECT_APP_ID`) for `$0` buying-power wallet funding once partner App ID is configured.
- **Live Robinhood round trip (`AAPL`, `2027-01-01`):** `20 XLM` bought `0.00615195 AAPL` in `36` seconds ([`fee993ec…3ea9`](https://stellar.expert/explorer/public/tx/fee993ec307f9ba6d17f0b5bcd405b21929639c63c24cd015a42f7d4b4463ea9) → [`0x6ae16a…70e8`](https://robinhoodchain.blockscout.com/tx/0x6ae16a7f815fb4faab5194bb702edb597ef5f3c2c080d60f91c56725e91270e8)), and the sale paid `16.7403669 XLM` back to Stellar in `1m 51s` ([`0xb2480a…636f`](https://robinhoodchain.blockscout.com/tx/0xb2480a0d19df40db956e92ea8ca9626c24f20c7a44ada904cedcaed85529636f) → [`889e496e…91e3`](https://stellar.expert/explorer/public/tx/889e496e89cdb2c24a510b8356ec8c1ebdc5c646a8e0f0c3c2b27534017f91e3)). Every step is in `EVIDENCE.md`.
- **ETH for gas:** a wallet with no ETH on Robinhood Chain cannot pay for its own sale. In this test the wallet swapped `0.00074086 AAPL` for gas first ([`0x94432e…c880`](https://robinhoodchain.blockscout.com/tx/0x94432ec59c994aa51c239f50d1a47e4e336d7ac89c6c5fafb9a882a4ad8ac880)). Robinhood buys now deliver about `$0.15` of ETH with the shares when the wallet holds less than `0.00005 ETH`, paid once and only after the shares land (`apps/web/lib/server/gasTopUp.ts`). Simulated on Base; not yet run with real money.

## Session 6, 2027-01-02 (Parallax Agent on Testnet)

### Implemented & Verified
- `ParallaxAgentVault` (Soroban, `soroban-sdk 30`): owner's rules per agent, approvals for large orders, auto-invest plans, per-order Circle forwarding fee under an owner ceiling. The owner's USDC stays in the owner's own wallet under a spending limit; each order pulls exactly its amount. 18 unit tests.
- Deployed to Stellar Testnet (`CBKHXS…AMUK`). An agent buy, an approved large order and a plan run were delivered on Base Sepolia through Circle CCTP V2 ([EVIDENCE.md](EVIDENCE.md)).
- SDK `ParallaxAgentVaultClient`; MCP tools `get_mandate`, `list_agent_orders`, `simulate_agent_order`, `build_agent_order`, live on production.
- ARCHITECTURE.md rewritten; agent flow diagram; README, CONTRIBUTING and the Parallax skill updated.

### Open
- Agent page, plan keeper, audit and multi-signature admin before any Mainnet agent.
