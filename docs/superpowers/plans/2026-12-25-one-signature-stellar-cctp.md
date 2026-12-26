# One-Signature Stellar XLM & USDC Cross-Chain Execution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reduce all Stellar Mainnet cross-chain Stock Buy and Swap flows (paying in USDC or XLM, with or without a Circle USDC trustline) from 2–3 Freighter popups down to 1 single signature via an upgraded `ParallaxCctpEntry` v2 contract wired to Aquarius Mainnet XLM/USDC liquidity and on-chain `delivery_recipient` verification.

**Architecture:** `ParallaxCctpEntry` (`CBI5…IZO3`) adds two backward-compatible entry points — `buy_stock_cross_chain_v2` (USDC + on-chain `delivery_recipient`) and `buy_stock_cross_chain_with_xlm` (atomic Aquarius `XLM → USDC` swap + Circle CCTP V2 burn, supporting both strict zero-custody `use_contract_swap = false` and 0-trustline `use_contract_swap = true`). `@parallaxtoken/stellar-sdk` exposes typed v2/XLM transaction builders and live Aquarius `estimate_swap` quoting, `apps/web/lib/server/settler.ts` verifies `delivery_recipient` directly from the signed Stellar envelope (retaining v1 SEP-53 fallback), and both `CrossChainBuyClient` and `StablecoinSwapClient` auto-select `use_contract_swap = !hasUsdcTrustline` for a 1-signature flow.

**Tech Stack:** Rust (`soroban-sdk 30.0.0`, `stellar-cli 30.0.1`, `wasm32v1-none`), TypeScript (`@stellar/stellar-sdk`, Vitest), Next.js 15 (`apps/web`), Vercel production deployment.

**Spec:** `docs/superpowers/specs/2026-12-25-one-signature-stellar-cctp-design.md`

## Global Constraints

- Soroban toolchain: `soroban-sdk = "30.0.0"`, `C:\Users\User\.cargo\bin\stellar.exe` (`stellar 30.0.1`), target `wasm32v1-none`, optimized `parallax_cctp_entry.wasm <= 128 KB`.
- Strict backward compatibility: legacy `buy_stock_cross_chain(CrossChainStockRequest)`, existing `EntryKey` variants (`Admin..Guard`), and error codes `1..=19` MUST remain unchanged (`ParallaxBatchRouter` compatibility).
- Mainnet contract addresses:
  - `ParallaxCctpEntry`: `CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3` (admin key `parallax-mainnet` = `GBJ2MKWKWAJHFINAKUBH2NMV4YAM4KOIC2ZF7U22DDSEXQYRIA2X5AVQ`)
  - Native XLM SAC: `CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA`
  - Circle Mainnet USDC SAC: `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75` (issuer `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`)
  - Aquarius Constant-Product XLM/USDC pool: `CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE`
- Zero principal custody invariant: `xlm.balance(&me) == xlm_before` and `usdc.balance(&me) == usdc_before + wrapper_take` (`+ remainder <= 9 stroops` when `use_contract_swap = true`).
- Rollout safety gate: Mainnet `CBI5…IZO3` upgrade and dual read-only Mainnet simulations (`--send=no`) for BOTH `use_contract_swap = false` and `use_contract_swap = true` against live Aquarius `CA6PU…CJBE` + live Circle `TokenMessengerMinter` MUST pass before pushing/deploying the updated frontend to Vercel.

## Review Focus

1. **Soroban `ScMap` key ordering mismatch:** Rust `#[contracttype]` structs require strictly lexicographically sorted `ScMap` keys; any misordered or missing key fails simulation on Mainnet — pinned in Task 2 (`sdk.test.ts`).
2. **Stale or unreachable Horizon trustline check:** If Horizon fails to load balances, `hasUsdcTrustline` must default conservatively to `false` (routing to Approach 2 `use_contract_swap = true`) so a user never hits a missing-trustline revert — pinned in Task 4 (`stellarWallet.ts`).
3. **Direct-to-user USDC v2/XLM burn passed to `/api/cctp/settle`:** If `mint_recipient` is the user's wallet (not the Parallax Settler), `settler.ts` must return `DIRECT_USDC_DELIVERED` and never attempt a stock swap or treat it as an error — pinned in Task 3 (`cctpEnvelope.test.ts` & `settler.ts`).
4. **Aquarius `estimate_swap` Soroban RPC timeout or bad quote:** Quote routes must gracefully fall back to Horizon SDEX without crashing or returning `0`, and `CrossChainBuyClient` / `StablecoinSwapClient` must enforce a `$1.00+` (`$1.70+` Solana) minimum USDC floor before opening Freighter — pinned in Task 4 & Task 5.
5. **Mainnet Soroban resource/footprint budget with real Aquarius pool `CA6PU…CJBE`:** Live Mainnet Aquarius pool may read additional storage entries compared to Testnet `MockAquariusPool` — pinned in Task 6 read-only Mainnet `--send=no` simulation gate for both Approach 1 and Approach 2 before any frontend release.

---

### Task 1: Verify & Commit `ParallaxCctpEntry` v2 and `MockAquariusPool`

**Files:**
- Modify: `contracts/soroban/Cargo.toml`
- Modify: `contracts/soroban/crates/cctp-entry/Cargo.toml`
- Modify: `contracts/soroban/crates/cctp-entry/src/lib.rs`
- Modify: `contracts/soroban/crates/cctp-entry/src/test.rs`
- Create: `contracts/soroban/crates/mock-aquarius-pool/Cargo.toml`
- Create: `contracts/soroban/crates/mock-aquarius-pool/src/lib.rs`

**Interfaces:**
- Produces (on-chain Soroban ABI on `ParallaxCctpEntry`):
  - `set_xlm_swap_pool(xlm_token: Address, swap_pool: Address) -> Result<(), CctpEntryError>`
  - `xlm_swap_config() -> Option<(Address, Address)>`
  - `buy_stock_cross_chain_v2(req: CrossChainStockRequestV2) -> Result<BytesN<32>, CctpEntryError>`
  - `buy_stock_cross_chain_with_xlm(req: CrossChainXlmStockRequest) -> Result<BytesN<32>, CctpEntryError>`
  - Preserved v1: `buy_stock_cross_chain(req: CrossChainStockRequest) -> Result<BytesN<32>, CctpEntryError>`

- [ ] **Step 1: Verify all Soroban workspace tests pass**

Run: `Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax\contracts\soroban"; cargo test --workspace`
Expected: PASS — all 19 tests passing across `parallax-cctp-entry`, `parallax-batch-router`, `parallax-book`, `parallax-router`, `parallax-oracle`, `parallax-deposit-router`, `parallax-agent-policy`.

- [ ] **Step 2: Build optimized `wasm32v1-none` WASMs and confirm size <= 128 KB**

Run:
```powershell
$st = "C:\Users\User\.cargo\bin\stellar.exe"
Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax\contracts\soroban"
& $st contract build --package parallax-cctp-entry
& $st contract build --package parallax-mock-aquarius-pool
Get-ChildItem target\wasm32v1-none\release\parallax_cctp_entry.wasm,target\wasm32v1-none\release\parallax_mock_aquarius_pool.wasm | Select-Object Name, Length
```
Expected: `parallax_cctp_entry.wasm` ~26.8 KB (`<= 131072` bytes), 16 exported functions including `buy_stock_cross_chain_v2`, `buy_stock_cross_chain_with_xlm`, `set_xlm_swap_pool`, `xlm_swap_config`.

- [ ] **Step 3: Commit verified Soroban contract upgrades**

```powershell
Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax"
git add contracts/soroban/Cargo.toml contracts/soroban/crates/cctp-entry/Cargo.toml contracts/soroban/crates/cctp-entry/src/lib.rs contracts/soroban/crates/cctp-entry/src/test.rs contracts/soroban/crates/mock-aquarius-pool/Cargo.toml contracts/soroban/crates/mock-aquarius-pool/src/lib.rs
git commit -m "feat(soroban): add 1-signature v2 USDC and dual-mode Aquarius XLM CCTP entry points"
```

---

### Task 2: Add v2, XLM Builders & Aquarius Quote Helper to `@parallaxtoken/stellar-sdk`

**Files:**
- Modify: `packages/stellar-sdk/src/constants.ts`
- Modify: `packages/stellar-sdk/src/contracts/cctp_entry.ts`
- Test: `packages/stellar-sdk/test/sdk.test.ts`

**Interfaces:**
- Consumes: Task 1 Soroban ABI (`CrossChainStockRequestV2` 13 sorted keys, `CrossChainXlmStockRequest` 15 sorted keys, Aquarius `estimate_swap(u32, u32, u128) -> u128`).
- Produces (exported from `@parallaxtoken/stellar-sdk`):
  - `STELLAR_MAINNET_AQUARIUS_XLM_USDC_POOL: string` (`'CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE'`)
  - `interface BuyStockCrossChainV2Params` (extends `BuyStockCrossChainParams` with `deliveryRecipient32: Uint8Array`)
  - `interface BuyStockCrossChainWithXlmParams` (`user`, `xlmAmountStroops: bigint`, `minUsdcOutStroops: bigint`, `destinationDomain`, `routeMode`, `mintRecipient32: Uint8Array`, `deliveryRecipient32: Uint8Array`, `ticker`, `minSharesWad: bigint`, `maxFeeStroops: bigint`, `maxWrapperFeeStroops: bigint`, `minFinalityThreshold?: number`, `approvalExpirationLedger: number`, `deadlineSec: bigint`, `useContractSwap: boolean`)
  - `ParallaxCctpClient.buildBuyStockCrossChainV2Op(params: BuyStockCrossChainV2Params): xdr.Operation`
  - `ParallaxCctpClient.prepareBuyStockCrossChainV2Tx(params: BuyStockCrossChainV2Params)`
  - `ParallaxCctpClient.buildBuyStockCrossChainWithXlmOp(params: BuyStockCrossChainWithXlmParams): xdr.Operation`
  - `ParallaxCctpClient.prepareBuyStockCrossChainWithXlmTx(params: BuyStockCrossChainWithXlmParams)`
  - `estimateAquariusXlmToUsdc(params: { rpcUrl?: string; networkPassphrase?: string; poolContractId?: string; xlmStroops: bigint; sourceAccount?: string }): Promise<bigint>`

- [ ] **Step 1: Write failing unit tests in `packages/stellar-sdk/test/sdk.test.ts`**

Add a `describe('ParallaxCctpClient v2 & XLM 1-Signature Builders', ...)` suite testing:
1. `buildBuyStockCrossChainV2Op` emits function `buy_stock_cross_chain_v2` with an `ScMap` whose 13 keys are strictly sorted lexicographically:
   `['amount','approval_expiration_ledger','deadline','delivery_recipient','destination_domain','max_fee','max_wrapper_fee','min_finality_threshold','min_shares_wad','mint_recipient','route_mode','ticker','user']`.
2. `buildBuyStockCrossChainWithXlmOp` emits function `buy_stock_cross_chain_with_xlm` with an `ScMap` whose 15 keys are strictly sorted lexicographically:
   `['approval_expiration_ledger','deadline','delivery_recipient','destination_domain','max_fee','max_wrapper_fee','min_finality_threshold','min_shares_wad','min_usdc_out','mint_recipient','route_mode','ticker','use_contract_swap','user','xlm_amount']`, encoding both `useContractSwap: false` and `useContractSwap: true`.
3. Both builders throw when `mintRecipient32.length !== 32` or `deliveryRecipient32.length !== 32`, and `buildBuyStockCrossChainWithXlmOp` throws when `xlmAmountStroops <= 0n` or `minUsdcOutStroops <= 0n`.
4. `STELLAR_MAINNET_AQUARIUS_XLM_USDC_POOL === 'CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE'`.

- [ ] **Step 2: Run SDK test suite to verify new tests fail**

Run: `Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax"; pnpm --filter @parallaxtoken/stellar-sdk test`
Expected: FAIL — `buildBuyStockCrossChainV2Op`, `buildBuyStockCrossChainWithXlmOp`, `STELLAR_MAINNET_AQUARIUS_XLM_USDC_POOL` not defined.

- [ ] **Step 3: Implement constants, v2/XLM builders, and `estimateAquariusXlmToUsdc`**

- In `packages/stellar-sdk/src/constants.ts`: export `STELLAR_MAINNET_AQUARIUS_XLM_USDC_POOL = 'CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE'`, `DEFAULT_SOROBAN_MAINNET_RPC = 'https://mainnet.sorobanrpc.com'`, and `AQUARIUS_SIMULATION_SOURCE = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7'`.
- In `packages/stellar-sdk/src/contracts/cctp_entry.ts`:
  - Implement `buildBuyStockCrossChainV2Op`, `prepareBuyStockCrossChainV2Tx`, `buildBuyStockCrossChainWithXlmOp`, and `prepareBuyStockCrossChainWithXlmTx` using strictly lexicographically ordered `ScMapEntry` lists matching the Rust structs and `fee: '500000'` (sufficient headroom before `prepareTransaction` adjusts exact resource fee).
  - Implement `estimateAquariusXlmToUsdc` constructing a dummy `Account(sourceAccount, '0')` transaction calling `Contract(poolContractId).call('estimate_swap', nativeToScVal(0, { type: 'u32' }), nativeToScVal(1, { type: 'u32' }), nativeToScVal(xlmStroops, { type: 'u128' }))`, calling `server.simulateTransaction(tx)`, and returning `BigInt(scValToNative(sim.result.retval))`.

- [ ] **Step 4: Run SDK tests and build**

Run: `Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax"; pnpm --filter @parallaxtoken/stellar-sdk test; if ($LASTEXITCODE -eq 0) { pnpm --filter @parallaxtoken/stellar-sdk build }`
Expected: PASS — all existing + new SDK tests pass and `tsc` compiles cleanly.

- [ ] **Step 5: Commit SDK changes**

```powershell
Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax"
git add packages/stellar-sdk/src/constants.ts packages/stellar-sdk/src/contracts/cctp_entry.ts packages/stellar-sdk/test/sdk.test.ts
git commit -m "feat(stellar-sdk): add 1-signature v2 USDC, Aquarius XLM CCTP builders, and quote helper"
```

---

### Task 3: Extract Pure On-Chain Envelope Decoder & Wire v2/XLM Verification in `settler.ts`

**Files:**
- Create: `apps/web/lib/cctpEnvelope.ts`
- Modify: `apps/web/lib/server/settler.ts:660-875`
- Test: `apps/web/lib/__tests__/cctpEnvelope.test.ts` (run via `pnpm exec tsx --test`)

**Interfaces:**
- Consumes: Task 2 `ParallaxCctpClient.buildBuyStockCrossChainOp`, `buildBuyStockCrossChainV2Op`, `buildBuyStockCrossChainWithXlmOp`, plus `DeliveryIntentTicker` from `apps/web/lib/deliveryIntent.ts`.
- Produces (`apps/web/lib/cctpEnvelope.ts`):
  - `export interface ExtractedStellarBuyIntent { intentVersion: 'v1' | 'v2' | 'xlm_v2' | null; user: string | null; ticker: DeliveryIntentTicker | null; destinationDomain: number | null; routeMode: number; amountStroops: bigint | null; xlmAmountStroops: bigint | null; minUsdcOutStroops: bigint | null; minSharesWad: bigint | null; deadlineSec: bigint | null; mintRecipientHex: string | null; deliveryRecipient: string | null; useContractSwap: boolean; }`
  - `export function decodeRecipient32(bytes: Uint8Array, destinationDomain: number): string | null` (EVM domains `0, 3, 6, 37`: requires first 12 bytes zero and returns `'0x' + hex(12..32)`; Solana domain `5`: returns Base58 string; zero bytes returns `null`)
  - `export function extractBuyIntentFromStellarEnvelope(envelopeXdr: string, expectedContractId: string, networkPassphrase?: string): ExtractedStellarBuyIntent`

- [ ] **Step 1: Write failing unit test `apps/web/lib/__tests__/cctpEnvelope.test.ts`**

Test all 6 cases using real `TransactionBuilder` envelopes built with `ParallaxCctpClient` (from `@parallaxtoken/stellar-sdk`):
1. `buy_stock_cross_chain` (v1) → `intentVersion === 'v1'`, `deliveryRecipient === null`, extracts `user`, `ticker`, `destinationDomain`, `amountStroops`, `deadlineSec`.
2. `buy_stock_cross_chain_v2` (EVM domain 6, Base stock or BSC USDC) → `intentVersion === 'v2'`, `deliveryRecipient === '0x7ba41dd2041ac7eb115bbaf48184c8d35a06f4b1'` (case-insensitive match), `mintRecipientHex` matches settler.
3. `buy_stock_cross_chain_with_xlm` (EVM domain 6, `useContractSwap: true`) → `intentVersion === 'xlm_v2'`, `xlmAmountStroops === 30_0000000n`, `minUsdcOutStroops === 3_4000000n`, `deliveryRecipient` decoded to `0x…`, `useContractSwap === true`.
4. `buy_stock_cross_chain_with_xlm` (Solana domain 5) → `intentVersion === 'xlm_v2'`, `deliveryRecipient` decoded to exact Base58 Solana public key.
5. Wrong contract ID (spoofed non-`CBI5…IZO3` contract) → ignored, returns `intentVersion === null, user === null`.
6. Malformed EVM `delivery_recipient` (non-zero leading 12 bytes on domain 6) or all-zero 32 bytes → `decodeRecipient32` returns `null`.

- [ ] **Step 2: Run test to verify failure**

Run: `Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax"; pnpm exec tsx --test apps/web/lib/__tests__/cctpEnvelope.test.ts`
Expected: FAIL — `cctpEnvelope` does not exist yet.

- [ ] **Step 3: Implement `apps/web/lib/cctpEnvelope.ts` and wire into `apps/web/lib/server/settler.ts`**

- Implement pure `base58Encode`, `decodeRecipient32`, and `extractBuyIntentFromStellarEnvelope` in `apps/web/lib/cctpEnvelope.ts` (zero `server-only` import, zero external dependencies beyond `@stellar/stellar-sdk` & `@parallax/registry`).
- In `apps/web/lib/server/settler.ts`:
  - Replace the local `extractBuyIntentFromStellarEnvelope` with the import from `@/lib/cctpEnvelope`.
  - Update the field validation after extraction: allow `intent.amountStroops !== null` (v1/v2) OR `intent.intentVersion === 'xlm_v2' && intent.xlmAmountStroops !== null`.
  - When `(intent.intentVersion === 'v2' || intent.intentVersion === 'xlm_v2') && intent.deliveryRecipient`:
    - Construct `verifiedIntent` directly from the on-chain signed envelope (`{ user: intent.user, ticker: intent.ticker, destinationDomain: intent.destinationDomain, recipient: intent.deliveryRecipient, amountStroops: (intent.amountStroops ?? intent.minUsdcOutStroops ?? 0n).toString(), deadlineSec: intent.deadlineSec.toString() }`) — skipping `lookupVerifiedIntent` (SEP-53).
    - Note: Downstream Circle Iris `mintRecipient` checks (`irisRecipient !== baseAcc.address.toLowerCase()` for domain 6, and Solana settler check for domain 5) remain untouched, so direct-to-user USDC burns cleanly return `DIRECT_USDC_DELIVERED` without attempting settlement.
  - For `intent.intentVersion === 'v1'`, preserve the exact existing `lookupVerifiedIntent` (SEP-53) path unchanged.

- [ ] **Step 4: Run envelope tests and `apps/web` typecheck**

Run:
```powershell
Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax"
pnpm exec tsx --test apps/web/lib/__tests__/cctpEnvelope.test.ts
if ($LASTEXITCODE -eq 0) { Set-Location apps/web; npx tsc --noEmit }
```
Expected: PASS — all 6 envelope tests pass and `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit envelope decoder and settler updates**

```powershell
Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax"
git add apps/web/lib/cctpEnvelope.ts apps/web/lib/__tests__/cctpEnvelope.test.ts apps/web/lib/server/settler.ts
git commit -m "feat(settler): verify on-chain v2 and XLM delivery_recipient without SEP-53"
```

---

### Task 4: Expose `hasUsdcTrustline` in Wallet State & Live Aquarius Quoting in Quote APIs

**Files:**
- Modify: `apps/web/lib/stellarWallet.ts:490-529`
- Modify: `apps/web/components/StellarWalletProvider.tsx:14-120`
- Modify: `apps/web/app/api/cctp/quote/route.ts:135-175`
- Modify: `apps/web/app/api/orbit/bridge-quote/route.ts:100-140`

**Interfaces:**
- Consumes: Task 2 `estimateAquariusXlmToUsdc` & `STELLAR_MAINNET_AQUARIUS_XLM_USDC_POOL`.
- Produces:
  - `fetchStellarWalletBalances(publicKey)` returns `{ xlm, usdc, hasUsdcTrustline: boolean, stocks, allAssets }` (defaults `hasUsdcTrustline: false` on Horizon error so Approach 2 is chosen safely).
  - `StellarBalances.hasUsdcTrustline: boolean` exposed via `useStellarWallet()`.
  - `/api/cctp/quote` and `/api/orbit/bridge-quote` quote `XLM → USDC` primarily from live Mainnet Aquarius `CA6PU…CJBE` `estimate_swap(0, 1, 100_0000000n)` (with `source: 'aquarius-soroban'`), falling back cleanly to Horizon SDEX on timeout/error.

- [ ] **Step 1: Add `hasUsdcTrustline` to `fetchStellarWalletBalances` and `StellarWalletProvider`**

- In `apps/web/lib/stellarWallet.ts`: compute `hasUsdcTrustline = (data.balances ?? []).some((b) => b.asset_code === 'USDC' && b.asset_issuer === MAINNET_USDC_ISSUER)` (and return `hasUsdcTrustline: false` in error/non-ok branches).
- In `apps/web/components/StellarWalletProvider.tsx`: add `hasUsdcTrustline: boolean` to `StellarBalances` (`EMPTY_BALANCES.hasUsdcTrustline = false`) and populate it in all `setBalances(...)` calls.

- [ ] **Step 2: Upgrade `fetchLiveXlmUsd` in `/api/cctp/quote/route.ts` and `/api/orbit/bridge-quote/route.ts`**

- Query `estimateAquariusXlmToUsdc({ xlmStroops: 100_0000000n })` first (with 4s timeout via `Promise.race` so slow Soroban RPC never blocks UI quotes); divide `Number(outStroops) / 1e7 / 100` to get exact Aquarius XLM/USD execution rate (`source: 'aquarius-soroban'`).
- On any exception/timeout or `outStroops <= 0n`, fall back to existing Horizon SDEX → Pyth Hermes chain.

- [ ] **Step 3: Verify TypeScript compilation**

Run: `Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax\apps\web"; npx tsc --noEmit`
Expected: PASS (exit 0).

- [ ] **Step 4: Commit wallet trustline detection & Aquarius quote upgrades**

```powershell
Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax"
git add apps/web/lib/stellarWallet.ts apps/web/components/StellarWalletProvider.tsx apps/web/app/api/cctp/quote/route.ts apps/web/app/api/orbit/bridge-quote/route.ts
git commit -m "feat(web): detect Stellar USDC trustline and quote live Mainnet Aquarius XLM/USDC"
```

---

### Task 5: Wire 1-Signature Execution into `CrossChainBuyClient.tsx` & `StablecoinSwapClient.tsx`

**Files:**
- Modify: `apps/web/components/CrossChainBuyClient.tsx:460-645`
- Modify: `apps/web/components/StablecoinSwapClient.tsx:745-895`

**Interfaces:**
- Consumes: Task 2 `prepareBuyStockCrossChainV2Tx`, `prepareBuyStockCrossChainWithXlmTx`, `estimateAquariusXlmToUsdc`; Task 3 on-chain settler decoding; Task 4 `balances.hasUsdcTrustline`.
- Produces:
  - Mainnet Stock Buy (USDC or XLM → Base / Solana): **1 Freighter signature** (zero SDEX pre-swap tx, zero SEP-53 popup).
  - Mainnet Swap (Stellar USDC or XLM → Base / Solana / BSC USDC): **1 Freighter signature** (zero SDEX pre-swap tx, zero BSC SEP-53 popup).

- [ ] **Step 1: Update `CrossChainBuyClient.tsx` Mainnet execution path to 1 signature**

- Keep Testnet `ParallaxRouter` flow intact when `!isMainnetMode()`.
- On Mainnet (`isMainnetMode()`):
  - Compute `userRecipientBytes` (user's Base `0x…` or Solana wallet/ATA 32 bytes) and `mintRecipientBytes` (Settler 32 bytes if `useAutoStockSettle`, else `userRecipientBytes`).
  - Note for Solana auto-delivery (`networkId === 'solana' && useAutoStockSettle`): `deliveryRecipient32 = encodeSolanaRecipient32(recipient.trim())` (owner pubkey), `mintRecipient32 = encodeSolanaRecipient32(settlerInfo!.solanaSettlerAddress!)`.
  - If `payAsset === 'USDC'`:
    - Remove the SEP-53 signing block & `/api/cctp/intent` POST completely on Mainnet!
    - Call `cctpClient.prepareBuyStockCrossChainV2Tx({ ... deliveryRecipient32, mintRecipient32 })` and submit via `submitPreparedTx`.
    - Status step: `Confirm in Freighter → Auto-delivering ${ticker}…` (single step!).
  - If `payAsset === 'XLM'`:
    - Check `balances.xlm >= payNum + 0.5` (reserve buffer for Stellar tx fee).
    - Compute `xlmStroops = BigInt(Math.round(payNum * 1e7))`.
    - Fetch live `estimatedUsdcStroops` via `estimateAquariusXlmToUsdc({ rpcUrl, networkPassphrase, xlmStroops, sourceAccount: wallet.publicKey })` (fallback to `BigInt(Math.floor(payNum * (quoteData?.xlmPriceUsd ?? 0.1) * 1e7))`), and set `minUsdcOutStroops = (estimatedUsdcStroops * 98n) / 100n` (2% slippage guard; enforce `minUsdcOutStroops >= 10_000_000n` / `$1.00` minimum before opening Freighter!).
    - Call `cctpClient.prepareBuyStockCrossChainWithXlmTx({ ... xlmAmountStroops: xlmStroops, minUsdcOutStroops, deliveryRecipient32, mintRecipient32, useContractSwap: !balances.hasUsdcTrustline })` and submit via `submitPreparedTx`.
    - Status step: `Confirm in Freighter → Swapping XLM & buying ${ticker}…` (single step!).

- [ ] **Step 2: Update `StablecoinSwapClient.tsx` Path 3 (Stellar → Base/BSC/Solana USDC) to 1 signature**

- Remove the separate `swapXlmToMainnetUsdcViaSdex` tx (for cross-chain Path 3) and remove the BSC SEP-53 `signStellarMessageSep53` + `/api/cctp/intent` block on Mainnet!
- Compute `mintRecipient32` (for BSC: Base settler; for Base: user EVM; for Solana: user USDC ATA) and `deliveryRecipient32` (for BSC: user EVM; for Base: user EVM; for Solana: user USDC ATA).
- If `fromAsset === 'USDC'`: call `cctpClient.prepareBuyStockCrossChainV2Tx(...)` → **1 Freighter popup**.
- If `fromAsset === 'XLM'`: check `stellarBalances.xlm >= validAmt + 0.5`, quote live `estimateAquariusXlmToUsdc`, enforce `$1.00` (`$1.70` Solana) minimum, and call `cctpClient.prepareBuyStockCrossChainWithXlmTx({ ... useContractSwap: !stellarBalances.hasUsdcTrustline })` → **1 Freighter popup**.
- Keep Path 2 (same-chain Stellar XLM ⇄ USDC on SDEX) untouched (already 1 signature).
- For BSC `setPendingBscSettle`, pass `{ txHash: sent.hash, signedIntent: null }` (or omit `signedIntent` since `settler.ts` now reads `delivery_recipient` directly from the on-chain v2/XLM tx!).

- [ ] **Step 3: Run full `apps/web` TypeScript typecheck & Next.js production build**

Run:
```powershell
Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax\apps\web"
npx tsc --noEmit
if ($LASTEXITCODE -eq 0) { pnpm build }
```
Expected: PASS — `tsc --noEmit` exits 0 and `next build` succeeds with 0 errors.

- [ ] **Step 4: Commit frontend 1-signature updates**

```powershell
Set-Location "C:\Users\User\.gemini\antigravity\scratch\parallax"
git add apps/web/components/CrossChainBuyClient.tsx apps/web/components/StablecoinSwapClient.tsx
git commit -m "feat(web): switch Mainnet Stellar Buy and Swap to 1-signature v2 and Aquarius XLM flows"
```

---

### Task 6: Mainnet Upgrade (`CBI5…IZO3`), Dual Read-Only Simulation Gate, Push & Vercel Deploy

**Files:**
- Modify: `.deployments/mainnet.json`

**Interfaces:**
- Consumes: Task 1 verified `parallax_cctp_entry.wasm`, Task 2–5 committed SDK/Settler/UI code, `parallax-mainnet` admin key (`GBJ2…5AVQ`).
- Produces: Live upgraded Mainnet `ParallaxCctpEntry` (`CBI5…IZO3`) wired to Aquarius `CA6PU…CJBE`, verified via read-only Mainnet simulations for BOTH Approach 1 and Approach 2, updated `.deployments/mainnet.json`, pushed `main`, and live `READY` Vercel deployment on `https://web-mu-rosy-80.vercel.app`.

- [ ] **Step 1: Upload v2 WASM & upgrade `CBI5…IZO3` on Stellar Mainnet**

Run (using `stellar 30.0.1` with `parallax-mainnet`):
1. Upload `contracts/soroban/target/wasm32v1-none/release/parallax_cctp_entry.wasm` to Stellar Mainnet (`stellar contract upload`) and record exact `v2WasmHash`.
2. Invoke `upgrade --new_wasm_hash <v2WasmHash>` on `CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3`.
3. Verify existing Mainnet `params` and `seq` preserved cleanly (`--send=no`).
4. Invoke `set_xlm_swap_pool --xlm_token CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA --swap_pool CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE` on `CBI5…IZO3`.
5. Verify `xlm_swap_config` returns `["CAS3J7…OWMA", "CA6PU…CJBE"]`.

- [ ] **Step 2: Mandatory Dual Read-Only Mainnet Simulation Gate (`--send=no`)**

Simulate BOTH paths against **live Stellar Mainnet** Aquarius pool `CA6PU…CJBE` + **live Mainnet Circle `TokenMessengerMinter`** (`CAE2G5Z…FTXL`) with ZERO funds spent:
1. **Approach 1 (`use_contract_swap = false`):** Simulate `buy_stock_cross_chain_with_xlm` using funded Mainnet USDC-trustline account `GAUHMVC66PDC2XMHLRE6PSKU3MDUIE3CO67EQUFL7WYSILJ3GZSPOIKH` (if funded with sufficient XLM) — confirm simulation succeeds and check `minResourceFee` / events!
2. **Approach 2 (`use_contract_swap = true`):** Simulate `buy_stock_cross_chain_with_xlm` using 0-trustline Mainnet account `GBJ2MKWKWAJHFINAKUBH2NMV4YAM4KOIC2ZF7U22DDSEXQYRIA2X5AVQ` (13.53 XLM, NO USDC trustline!) spending `10 XLM` (~`$1.18 USDC` > `$1.00 min_transfer`!) — confirm simulation succeeds with zero errors, valid auth tree, `xlmDelta == 0`, and `CrossChainStockInitiatedV2` emitted!
3. **1-Sig USDC v2 (`buy_stock_cross_chain_v2`):** Simulate on Mainnet — confirm clean simulation!

**HARD STOP GATE:** If ANY Mainnet simulation fails, STOP immediately, diagnose, and fix BEFORE deploying the frontend!

- [ ] **Step 3: Update `.deployments/mainnet.json`, commit, push, and deploy Vercel production**

1. Update `.deployments/mainnet.json` `parallaxCctpEntry.wasmHash` to the verified v2 WASM hash, add `upgradeTx`, `aquariusXlmUsdcPool: "CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE"`, and `setPoolTx`.
2. Commit `.deployments/mainnet.json` and push `origin main`.
3. Trigger Vercel production deployment via `create_deployment` (`withLatestCommit: true`) on `prj_GOAcC746EsTzWLvVKPZpQGcmBxxP` and wait until `state === 'READY'` with `aliasError === null`.
