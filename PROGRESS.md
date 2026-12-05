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

### Pending to Be Deployed
- **Stellar Mainnet Soroban Contracts:** Security audit + Mainnet deployment of `ParallaxBook`, `WrapperRegistry`, `ParallaxRouter`, `ParallaxOracle`, and `ParallaxCctpEntry` wired to real Circle Mainnet CCTP V2 TokenMessenger (`.deployments/mainnet.json`).
- **Solana Mainnet CCTP Flow:** Adopting Option B (direct CCTP USDC + client-signed Jupiter swap, \$0 deploy); custom Anchor forwarder (`contracts/solana/`) ready if/when automated CPI is desired.
- **Mainnet Environment Flip:** Switch Vercel env `STELLAR_NETWORK=mainnet` / `NEXT_PUBLIC_STELLAR_NETWORK=mainnet` once Mainnet contracts are live.
- **Custom Production Domain:** Attach custom domain to Vercel project `web` (currently `web-mu-rosy-80.vercel.app`).
- **Hosted Stellar Keeper Daemon & SEP-24 Fiat Anchors:** Always-on keeper for Phase 3 standing orders and licensed SEP-24 anchor integration (currently disabled `enabled: false`).
- **Phase 3 Native & 1:1 Pegged Stocks on Stellar:** Vault-backed Proof-of-Reserve pegged SACs + regulated RWA issuer onboarding on Stellar Mainnet.


