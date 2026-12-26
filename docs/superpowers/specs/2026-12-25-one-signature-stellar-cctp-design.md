# One-Signature Stellar XLM & USDC Cross-Chain Execution Design

**Date:** 2026-12-25  
**Status:** Draft for Review (Testnet-Verified; Mainnet Untouched)  
**Target Contracts:** `ParallaxCctpEntry` (`CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3`)  
**Target Packages:** `contracts/soroban/crates/cctp-entry`, `packages/stellar-sdk`, `apps/web`

---

## 1. Problem & Goal

Today, buying a stock or bridging to BNB Chain from Stellar Mainnet requires up to **3 Freighter signatures**:

1. **Classic Stellar SDEX tx** (`swapXlmToMainnetUsdcViaSdex`) — converts XLM → Circle USDC because Soroban transactions cannot mix classic `PathPaymentStrictSend` with `InvokeHostFunction`.
2. **Off-chain SEP-53 message** (`signStellarMessageSep53`) — binds the user's final destination wallet (`0x…` or Solana address) to the burn because `ParallaxCctpEntry` v1 only stores `mint_recipient` (which points to Parallax's Settler for auto-delivery).
3. **Soroban CCTP burn tx** (`ParallaxCctpEntry::buy_stock_cross_chain`) — collects wrapper fee, approves Circle `TokenMessengerMinter`, and executes `deposit_for_burn_with_hook`.

**Goal:** Reduce **all** Stellar Mainnet cross-chain Stock Buy and Swap flows (paying in either **USDC** or **XLM**, including brand-new XLM-only wallets with **zero Circle USDC trustline**) to **1 single Freighter signature**, with **zero principal custody** and **100% backward compatibility** for legacy v1 callers.

---

## 2. Verified Mainnet & Testnet Evidence

### Live Stellar Mainnet Liquidity (Read-Only Verified)
- **Aquarius Constant-Product XLM/USDC pool** (`CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE`):
  - Reserves: ~6.98M XLM + ~$826K USDC (~$1.65M TVL), **0.05% fee**.
  - Quote: `100 XLM → 11.8313 USDC` (beats Classic SDEX `11.8302 USDC`); `1,000 XLM → 118.298 USDC` (~0.01% price impact).
  - Token order: `get_tokens() == [CAS3J7…OWMA (XLM), CCW67T…MI75 (USDC)]`.
- **Aquarius CLMM XLM/USDC pool** (`CBBMQBNHB2FYVZYV7VNHOJHUMTFJLR4PUMRVQYNW6RHIKZO2NQMIBUCV`):
  - Reserves: ~17.93M XLM + ~$1.20M USDC (~$3.3M TVL), 0.10% fee; identical `swap(user, in_idx, out_idx, in_amount, out_min) -> u128` interface, available as an admin-switchable fallback without contract redeployment.
- **Soroswap XLM/USDC pool:** Rejected (~10% slippage on 1,000 XLM).

### Live Stellar Testnet Audit (Completed Against Real Circle CCTP V2)
Tested end-to-end on Stellar Testnet sandbox `CC5JH55BDAF3ZOMUPXQE5I6ENN6DAQGGRB2MIVFGOWUBN537VRCRBGIA` (deployed as v1, upgraded in-place to v2 via `upgrade()`, wired to real Circle Testnet `TokenMessengerMinter` `CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP` and `MockAquariusPool` `CAOZQB7HVMRDPBAKKGC3ASCZLXZZYLTZU6JYMMQDRCJWGTDCFNMMOVGA`):

| Scenario | Stellar Testnet Tx | Contract Deltas | Circle Iris → Base Sepolia |
| --- | --- | --- | --- |
| Live v1 → v2 `upgrade()` | `83561d26…3bad860` | Storage preserved (`params`, `domains`, `seq`) | N/A |
| 1. Legacy v1 USDC burn | `184e6108…77a162f` | `0 XLM / 0 USDC` | `CONFIRMED` (`0xf8f03612…`) |
| 2. 1-Sig USDC v2 (on-chain `delivery_recipient`) | `be04b8dd…bba1831` | `0 XLM / 0 USDC` | `CONFIRMED` (`0x914274d0…`) |
| 3. 1-Sig XLM Approach 1 (`use_contract_swap=false`, USDC trustline) | `17fe8834…bb4c81d` | `0 XLM / 0 USDC` | `CONFIRMED` (`0x116d607d…`) |
| 4. 1-Sig XLM Approach 2 (`use_contract_swap=true`, **0 USDC trustline**) | `3de600bd…d01a2a9` | `0 XLM / 3 stroops dust` | `CONFIRMED` (`0xf6ea3d8b…`) |

All adversarial reverts passed live on Testnet: reversed pool `[USDC, XLM]` (`Error #21`), slippage breach (`InvalidAction`), malformed EVM `delivery_recipient` (`Error #23`), zero `delivery_recipient` (`Error #22`), and `withdraw_fees` swept contract balances to exact `0 XLM / 0 USDC / 0 accrued_fees`.

---

## 3. Architecture

### 3.1 Smart Contract Layer (`contracts/soroban/crates/cctp-entry`)

1. **Backward-Compatible Storage & Upgradeability:**
   - Existing `EntryKey` variants (`Admin..Guard`) and `CctpEntryError` codes (`1..=19`) remain untouched.
   - New storage keys appended at the end of `EntryKey`: `XlmToken`, `XlmSwapPool`.
   - New error codes appended (`20..=25`): `XlmSwapNotConfigured`, `SwapPoolInvalid`, `DeliveryRecipientZero`, `DeliveryRecipientShape`, `SwapOutputTooLow`, `XlmAmountInvalid`.
   - Legacy `buy_stock_cross_chain(req: CrossChainStockRequest)` remains 100% unchanged (preserves `ParallaxBatchRouter` and legacy callers).

2. **Admin Pool Pinning (`set_xlm_swap_pool`):**
   - Admin-only; calls `AquariusPool::get_tokens()` on the target pool and fails closed with `SwapPoolInvalid` unless `tokens.len() == 2 && tokens[0] == xlm_token && tokens[1] == usdc`.
   - User requests can never supply an arbitrary pool contract address.

3. **Two Additive 1-Signature Entry Points:**
   - **`buy_stock_cross_chain_v2(env, req: CrossChainStockRequestV2)`** *(1-sig USDC)*:
     - Adds `delivery_recipient: BytesN<32>` validated non-zero and EVM zero-padded (`bytes[0..12] == 0`) when `domain_cfg.evm_style` is true.
     - Collects `wrapper_take`, burns full canonical `net_burned = floor_10(amount - wrapper_take)` (Circle deducts `forward_fee` inside `net_burned` on destination so zero forward fee is stranded), verifies `usdc.balance(&me) == bal_before + wrapper_take`, and emits `CrossChainStockInitiatedV2`.
   - **`buy_stock_cross_chain_with_xlm(env, req: CrossChainXlmStockRequest)`** *(1-sig XLM, dual-mode)*:
     - **`use_contract_swap = false` (Approach 1 — wallets WITH Circle USDC trustline):**
       1. Calls `AquariusPool::swap(&req.user, 0, 1, xlm_amount, min_usdc_out)` directly on the user's address.
       2. Pulls `wrapper_take` (if `> 0`), approves Circle `TokenMessengerMinter`, and invokes `deposit_for_burn_with_hook(&req.user, ...)`.
       3. Enforces dual postconditions: `xlm.balance(&me) == xlm_before` and `usdc.balance(&me) == usdc_before + wrapper_take`.
     - **`use_contract_swap = true` (Approach 2 — brand-new wallets WITHOUT Circle USDC trustline):**
       1. Transfers `req.xlm_amount` from `req.user` to `me`.
       2. Calls `env.authorize_as_current_contract(...)` scoped strictly to `xlm.transfer(me, swap_pool, req.xlm_amount)` and invokes `AquariusPool::swap(&me, 0, 1, xlm_amount, min_usdc_out)`.
       3. Approves Circle `TokenMessengerMinter` for `net_burned = floor_10(usdc_swapped - wrapper_take)` and invokes `deposit_for_burn_with_hook(&me, ...)`.
       4. Enforces dual postconditions: `xlm.balance(&me) == xlm_before` and `usdc.balance(&me) == usdc_before + wrapper_take + remainder` (where `0 <= remainder <= 9` stroops `<= $0.0000009`, accrued into `AccruedFees`).
     - Both modes emit `CrossChainStockInitiatedV2` with `user`, `delivery_recipient`, `xlm_spent`, `amount` (`usdc_swapped`), `net_burned`, `remainder`, and `contract_swap`.

4. **`withdraw_fees` Accounting Fix:**
   - Rejects `amount <= 0` and decrements `EntryKey::AccruedFees` by `amount` on withdrawal.

---

### 3.2 SDK Layer (`packages/stellar-sdk`)

- **`src/constants.ts`**: Export `STELLAR_MAINNET_AQUARIUS_XLM_USDC_POOL = 'CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE'`.
- **`src/contracts/cctp_entry.ts`**:
  - Add interfaces `BuyStockCrossChainV2Params` and `BuyStockCrossChainWithXlmParams`.
  - Add `buildBuyStockCrossChainV2Op` / `prepareBuyStockCrossChainV2Tx` (13 lexicographically sorted `ScMap` keys matching `CrossChainStockRequestV2`).
  - Add `buildBuyStockCrossChainWithXlmOp` / `prepareBuyStockCrossChainWithXlmTx` (15 lexicographically sorted `ScMap` keys matching `CrossChainXlmStockRequest`).
  - Add `estimateAquariusXlmToUsdc({ rpcUrl, networkPassphrase, poolContractId, xlmStroops, sourceAccount })` calling read-only `estimate_swap(0, 1, xlmStroops)` via Soroban RPC simulation.
- **`test/sdk.test.ts`**: Add unit tests for v2 and XLM `ScMap` key ordering, 32-byte validation of `mintRecipient32` and `deliveryRecipient32`, and v1 non-regression.

---

### 3.3 Backend Settler & Quote Layer (`apps/web/lib/server/settler.ts`, API routes)

1. **On-Chain Envelope Parsing (`extractBuyIntentFromStellarEnvelope`):**
   - Keep strict `invokedContractId === PARALLAX_CCTP_ENTRY_ID` (`CBI5…IZO3`) verification (M10 guard).
   - Support all three functions:
     - `buy_stock_cross_chain_v2`: extracts `user`, `ticker`, `destinationDomain`, `routeMode`, `amountStroops`, `minSharesWad`, `deadlineSec`, `mintRecipientBytes`, `deliveryRecipientBytes` (`intentVersion: 'v2'`).
     - `buy_stock_cross_chain_with_xlm`: extracts `user`, `ticker`, `destinationDomain`, `routeMode`, `xlmAmountStroops`, `minUsdcOutStroops`, `minSharesWad`, `deadlineSec`, `mintRecipientBytes`, `deliveryRecipientBytes`, `useContractSwap` (`intentVersion: 'xlm_v2'`).
     - `buy_stock_cross_chain`: legacy v1 (`intentVersion: 'v1'`), unchanged.

2. **Eliminating SEP-53 Dependency for v2 / XLM Txs (`settleCrossChainStockTx`):**
   - For `v2` and `xlm_v2`:
     - Verify `mintRecipientBytes` matches Parallax's expected Settler address for the destination domain (Base settler `0xA432…3bF3` for domain 6; Solana settler for domain 5). If `mint_recipient` is NOT the settler (i.e., direct-to-user USDC transfer), return `DIRECT_USDC_DELIVERED` and do not attempt settlement.
     - Decode `deliveryRecipientBytes` directly into the verified recipient address:
       - Domain 6 (Base & Base→BSC intent): validate first 12 bytes are zero, format last 20 bytes as `0x…` EVM address.
       - Domain 5 (Solana): encode 32 bytes as Base58 Solana public key (`PublicKey` / `bs58`).
     - Skip `lookupVerifiedIntent` (SEP-53) completely because `delivery_recipient` is cryptographically signed inside the Stellar transaction envelope itself.
   - For `v1`: retain existing `lookupVerifiedIntent` (SEP-53) check unchanged.

3. **Quote APIs (`/api/cctp/quote`, `/api/orbit/bridge-quote`):**
   - Query live Aquarius `CA6PU…CJBE` `estimate_swap(0, 1, xlmStroops)` on Stellar Mainnet RPC for exact XLM → USDC pricing (with Horizon classic SDEX fallback if Soroban RPC times out).

---

### 3.4 Frontend Layer (`apps/web/`)

1. **Trustline Detection (`lib/stellarWallet.ts`, `components/StellarWalletProvider.tsx`):**
   - Return `hasUsdcTrustline: boolean` from `fetchStellarWalletBalances()` using the already-fetched Horizon `/accounts/{pub}` response (`asset_code === 'USDC' && asset_issuer === MAINNET_USDC_ISSUER`). Zero extra network calls.

2. **Stock Buy (`components/CrossChainBuyClient.tsx`):**
   - **Mainnet USDC:** 1 Freighter popup calling `prepareBuyStockCrossChainV2Tx` (`deliveryRecipient32 = userRecipientBytes`; `mintRecipient32 = settlerBytes` when auto-delivery is on, else `userRecipientBytes`). Removes SEP-53 popup and `/api/cctp/intent` round-trip.
   - **Mainnet XLM:** 1 Freighter popup calling `prepareBuyStockCrossChainWithXlmTx` (`useContractSwap = !balances.hasUsdcTrustline`, `minUsdcOutStroops = floor(quotedUsdcStroops * 0.98)`). Removes classic SDEX swap tx and SEP-53 popup.
   - Single-step progress label (`Confirm in Freighter → Delivering ${ticker}…`).

3. **Swap (`components/StablecoinSwapClient.tsx`):**
   - **Stellar USDC → Base / Solana / BSC USDC:** 1 Freighter popup via `prepareBuyStockCrossChainV2Tx` (for BSC, `mintRecipient32 = baseSettlerBytes` and `deliveryRecipient32 = userEvmBytes` — removes SEP-53 popup; for Base/Solana, both set to user wallet/ATA).
   - **Stellar XLM → Base / Solana / BSC USDC:** 1 Freighter popup via `prepareBuyStockCrossChainWithXlmTx` (`useContractSwap = !stellarBalances.hasUsdcTrustline`). Removes separate SDEX tx and BSC SEP-53 popup.
   - **Stellar XLM ⇄ Stellar USDC (same-chain):** Unchanged (already 1 signature on SDEX).

---

## 4. Error Handling & Edge Cases

- **Slippage Exceeded:** If Aquarius pool price moves >2% between quote and execution, `AquariusPool::swap` reverts atomically inside the single Soroban tx — **0 XLM and 0 USDC move**.
- **Output Below Minimum Transfer ($1.00):** If `usdc_swapped < params.min_transfer`, `ParallaxCctpEntry` reverts atomically (`AmountOutOfRange`) — **0 XLM moves**.
- **Solana Direct USDC Without ATA:** Existing pre-flight ATA check remains in place before signing.
- **Testnet Mode (`NEXT_PUBLIC_STELLAR_NETWORK !== 'mainnet'`):** Keeps Testnet `ParallaxRouter` fallback intact unless a Testnet swap pool is configured.
- **Aquarius RPC Quote Failure:** Quote API falls back cleanly to Horizon SDEX price; if Soroban tx simulation fails during `prepareTransaction`, the user gets a clear error before Freighter ever opens.

---

## 5. Verification & Mainnet Rollout Plan

1. **Automated Tests:**
   - `contracts/soroban`: `cargo test --workspace` + `stellar contract build --package parallax-cctp-entry` (`<= 128 KB`).
   - `packages/stellar-sdk`: `pnpm --filter @parallaxtoken/stellar-sdk test && pnpm --filter @parallaxtoken/stellar-sdk build`.
   - `apps/web`: unit test for `extractBuyIntentFromStellarEnvelope` (v1, v2, xlm_v2) + `npx tsc --noEmit` + `pnpm build`.
2. **Mainnet Contract Upgrade & Read-Only Simulation Gate:**
   - Upload `parallax_cctp_entry.wasm` to Stellar Mainnet and call `upgrade()` on `CBI5…IZO3` via `parallax-mainnet`.
   - Call `set_xlm_swap_pool(CAS3J7…OWMA, CA6PU…CJBE)` via `parallax-mainnet`.
   - Run **read-only Mainnet simulations (`--send=no`)** of BOTH:
     - `buy_stock_cross_chain_with_xlm` (`use_contract_swap = false`) using a funded USDC-trustline account (`GAUHMVC…OIKH`), and
     - `buy_stock_cross_chain_with_xlm` (`use_contract_swap = true`) using a 0-trustline account (`GBJ2MKW…5AVQ`),
     verifying real Mainnet Aquarius `CA6PU…CJBE` + real Mainnet Circle `TokenMessengerMinter` CPU, footprint, auth trees, and event sizes pass before shipping the frontend.
3. **Production Release:**
   - Update `.deployments/mainnet.json` with the new v2 `wasmHash` and pinned Aquarius pool ID.
   - Commit, push to `origin/main`, and deploy to Vercel production (`web-mu-rosy-80.vercel.app`).
