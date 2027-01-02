# DTCC & Regulated Equities Integration Plan for Parallax (Draft)

*Updated, 2027-01-02 — All 4 pillars and Lane 2 are implemented, verified locally, and live on Stellar Testnet (`ParallaxDvpRouter` `CALF3AAJZKGR6MNEZB4YAU7F4WIAOL4LBOT57N5T5JXHTCWTAQXZ5DXV`, live DvP buy `e06e785a…53b8` + collateral swap `d9d60e71…2521` with zero contract custody; Testnet `ParallaxOracle` `CDJLRU…LQ46` and `WrapperRegistry` `CCMRGJ…ZIZ4` upgraded). Mainnet remains untouched (`NEXT_PUBLIC_ENABLE_STELLAR_DTS=false`).*

---

## 1. Executive Summary & Why Timing Matters Right Now

On **May 27, 2026**, DTCC and the Stellar Development Foundation (SDF) jointly announced plans to bring **DTC-custodied U.S. equities (Russell 1000), major ETFs (SPY/QQQ), and U.S. Treasuries** onto the **Stellar public blockchain** under the SEC's December 2025 No-Action Letter.

- **October 28, 2026:** The **DTCC Tokenization Service (DTS)** launched in production on private permissioned networks (Canton Network and Hyperledger Besu) with 20+ Day-1 DTC participants, including developer-first broker-dealers **Alpaca**, **DriveWealth**, and **Apex Clearing**, plus ecosystem collaborators **Ondo**, **Chainlink**, **Fireblocks**, and **Taurus**.
- **H1 2027 (next 1–6 months):** Stellar is slated as a primary public blockchain expansion for DTS, leveraging Stellar's native **Stellar Asset Contract (SAC / SEP-41)** flags (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, `AUTH_CLAWBACK_ENABLED`) alongside **OpenZeppelin's Soroban RWA (ERC-3643 / T-REX)** compliance architecture.

Parallax's [ROADMAP.md](../ROADMAP.md) already defines **Stage 4 ("Stocks on Stellar")** around this exact DTCC + SDF announcement, and [PROPOSAL.md](../PROPOSAL.md) explicitly notes that regulated Stellar assets require issuer approval before contracts can hold them.

**Key takeaway:** Parallax cannot connect directly to DTCC today (Way 1 requires DTC participant status and a Legal Entity Identifier), **but Parallax can integrate the DTCC ecosystem today through a hybrid of Way 3 (free, zero-gatekeeping Stellar-native readiness) and Way 2 (regulated DTCC-connected partners like Dinari, Ondo, and later Alpaca ITN).**

---

## 2. Master Feasibility & Value Table: DTCC Ecosystem → Parallax

| Source / Pathway | Access & Cost Today | Feasibility for Parallax | What Parallax Obtains From Them | Exact Parallax Modules Touched | Recommended Phase |
|---|---|---|---|---|---|
| **Way 1: Direct DTCC (`DTS`, `ComposerX`, `Digital Launchpad`)** | Restricted to regulated DTC participants (banks, broker-dealers, custodians) with LEI + MyDTCC SAC + enterprise fees. *API docs are free to read.* | **Not feasible directly today** (requires regulated institutional entity). | Native 1:1 DTC digital twins of Russell 1000 stocks, ETFs, and Treasuries with identical CUSIP & legal ownership rights; `LedgerScan` reconciliation schemas. | Reference schemas only today (`docs/`, `packages/verify/` receipt format). | **Track & align schemas now**; partner via Way 2 when DTS lands on Stellar (H1 2027). |
| **Way 2A: Dinari (`dShares` API, built on Alpaca ITN)** | **Free self-serve Sandbox** (`partners.dinari.com`, testnet faucet, TS SDK). **Production:** Registered LLC/Corp + KYB + commercial agreement + user KYC (Managed or BYO Persona/Sumsub). | **High — immediate sandbox, near-term production (post-KYB).** Dinari natively supports **Base Mainnet (`8453`)** — which Parallax *already* reaches in 1 signature from Stellar via `ParallaxCctpEntry` v2 + Circle CCTP V2! | • True **1:1 DTC-backed equities** (tokenization-on-demand via brokerage, zero thin-pool DEX slippage)<br>• **100+ U.S. stocks & ETFs** across 85+ Reg S countries + eligible U.S. self-custody path<br>• Real **dividends (`USD+`)**, stock splits, and corporate-action webhooks<br>• Clean **broker-dealer-of-record legal shield** (Parallax stays a tech/routing interface). | • `packages/registry/` (add `DINARI` issuer + Base `dShares` tokens)<br>• `apps/web/lib/server/dinari.ts` (sandbox/prod adapter + webhooks)<br>• `apps/web/lib/server/shelf.ts` (5th verified issuer on The Shelf)<br>• Opt-in "Regulated 1:1" buy/sell tab alongside instant DEX venues. | **Phase B (Sandbox now for $0; Production after entity/KYB).** |
| **Way 2B: Ondo Finance (`Ondo Stocks` / Global Markets — DTCC DTS collaborator)** | Public on-chain tokens + institutional API (KYB for direct mint/redeem; **read-only pricing/weighing & DEX routing are open today**). | **High.** Ondo launched **200+ tokenized U.S. stocks & ETFs on Solana** (Jan 2026, Token-2022 Transfer Hooks) and Base/Ethereum, and already runs `USDY` on Stellar. Parallax's Soroban `Issuer` enum (`contracts/soroban/crates/types/src/lib.rs`) **already reserves `Issuer::Ondo = 1`!** | • Instant expansion of **The Shelf** share-weighing to 200+ stocks on **Solana & Base** (chains Parallax already bridges to via CCTP V2)<br>• Just-in-time NYSE/NASDAQ liquidity with **total-return dividend reinvestment**<br>• Path to Ondo's U.S. transfer-agent equities & Stellar RWA rails. | • `packages/registry/src/cctp.ts` & `listings.ts` (register verified Ondo Solana/Base tokens)<br>• `apps/web/lib/server/shelf.ts` (weigh Ondo vs. Base `*c`, Solana `xStocks`, Robinhood, Binance)<br>• `contracts/soroban/crates/registry/` (already has `Issuer::Ondo`). | **Phase A/B (Shelf weighing now for $0; API/mint integration later).** |
| **Way 2C: Alpaca ITN / DriveWealth / Apex Clearing (Day-1 DTCC DTS Participants)** | Enterprise B2B onboarding (sales review, registered entity, KYB, legal counsel). | **Medium-term (Months 3–6+)** once Parallax has an entity and non-team user traction. | **Direct upstream pipe to DTCC DTS on Stellar (H1 2027)** — 24/7 in-kind mint/redeem between DTC custody and on-chain Stellar/EVM tokens, unlocking zero-bridge native Stellar stocks for `ParallaxBook` and `ParallaxAgentVault`. | Backend conversion adapter behind the Way 3 `CustodyAdapter` interface; zero Soroban rewrite if Way 3 is built first. | **Phase C (Post-KYB / H1 2027 Stellar DTS launch).** |
| **Way 3A: Stellar-Native DTCC Compliance Readiness (`AUTH_REQUIRED` SAC + OpenZeppelin Soroban RWA / ERC-3643)** | **100% Free** (open-source OpenZeppelin `stellar-tokens` RWA contracts + Stellar Testnet/Mainnet). | **Immediate — build today with zero gatekeeping.** | Makes `WrapperRegistry`, `ParallaxBook`, and `ParallaxAgentVault` **Day-1 compatible** with DTCC's H1 2027 Stellar tokens, Franklin Templeton `BENJI`, and any ERC-3643-style Soroban RWA (trustline auth checks, freeze/clawback survivability, on-chain identity registry verification without storing PII on-chain). | • `contracts/soroban/crates/registry/` (add `requires_auth` / `compliance_hook` per wrapper)<br>• `contracts/soroban/crates/book/` & `agent-vault/` (pre-flight authorization/eligibility check before order/plan placement)<br>• Testnet mock `AUTH_REQUIRED` / OZ RWA stock token for end-to-end tests. | **Phase A (Immediate — $0, high Drips/SCF value).** |
| **Way 3B: Chainlink Data Feeds & Smart NAV on Stellar Mainnet** | **100% Free** to read on-chain! Chainlink's shared Soroban Data Feeds proxy is **live on Stellar Mainnet today** (`CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ`, queried by 32-byte `data_id`). | **Immediate — live on Stellar Mainnet today.** | Institutional-grade, DTCC-aligned on-chain price oracle source for `ParallaxOracle` v2 (alongside Reflector SEP-40 and Aquarius), plus **Smart NAV / Data Streams** readiness for tokenized ETFs & Treasuries. | • `contracts/soroban/crates/oracle/` (add Chainlink Stellar proxy adapter reading by `data_id`)<br>• `packages/registry/src/stellar.ts` (record live Mainnet Chainlink proxy & feed IDs). | **Phase A (Immediate — $0, directly strengthens Mainnet Soroban depth).** |
| **Way 3C: Swappable Custody Adapter + `LedgerScan`-Style Receipts** | **100% Free** (pure TypeScript + existing `packages/verify`). | **Immediate — clean architectural seam.** | Decouples Parallax's UI/Agent Vault from any single custody backend (`createEntity`, `checkKyc`, `whitelistWallet`, `requestMint`, `requestRedeem`, `getCorporateActions`, `reconcile`). Upgrades Parallax's order receipts (`/verify` + `AGENT_UPGRADE.md`) with CUSIP, backing model (`DTC_1_TO_1` vs `TRACKER_NOTE`), corporate-action adjustments, and compliance status. | • New `apps/web/lib/server/custody/adapter.ts` + `mock.ts` + `dinariSandbox.ts`<br>• `packages/verify/` & `/app/agent` receipts schema. | **Phase A/B (Immediate design, plug in Dinari Sandbox first).** |
| **Global DTCC Equivalents (`Euroclear D-FMI`, `Clearstream D7`, `SIX / SDX`, `SWIFT`)** | Institutional access only (docs public). | **Out of scope for V1/V2.** | Relevant only if Parallax expands beyond U.S. equities into European/Swiss tokenized equities, Eurobonds, or EURC-settled securities (`SIX/SDX` is the closest regulated equity venue outside the U.S.). | None today. | **Later (Stage 4+ multi-region expansion).** |

---

## 3. Why Implementing DTCC Alignment Into Parallax Makes Strategic Sense

1. **Solves Parallax's #1 Structural Limit (Thin DEX Pools & Synthetic Trackers):**
   Today, Parallax's live Base (`*c`), Solana (`xStocks`), and BSC (`bStocks`) routes trade against DEX pools that suffer from thin liquidity on larger orders, weekend spread widening, and tracker-note legal structures (no direct shareholder/dividend rights, issuer-specific spreads). Connecting to DTCC-ecosystem partners (Dinari / Ondo / Alpaca ITN) unlocks **brokerage-backed NYSE/NASDAQ depth**, **true 1:1 DTC custody**, and **real dividends + corporate actions**.
2. **Directly Bridges Stage 1 → Stage 4 of [ROADMAP.md](../ROADMAP.md) Ahead of H1 2027:**
   DTCC + SDF already named Stellar for H1 2027 public-chain DTS rollout. Almost no Stellar apps today handle `AUTH_REQUIRED` / `AUTH_REVOCABLE` SAC flags or OpenZeppelin Soroban RWA (ERC-3643) compliance hooks cleanly inside order books and agent vaults. Building that layer into `WrapperRegistry`, `ParallaxBook`, and `ParallaxAgentVault` now makes Parallax **first-in-line** when regulated U.S. equities land natively on Stellar.
3. **Eliminates the Destination Settler Trust Bottleneck Over Time:**
   Right now Parallax uses a server-held settler wallet on Base/Robinhood (and is building `ParallaxCctpHookReceiver` for Stage 2). With regulated tokenization-on-demand partners (Way 2) and native Stellar DTS tokens (Stage 4), USDC flows directly to a regulated broker-dealer / transfer agent or settles atomically on Stellar with **zero Parallax-held custody wallet**.
4. **Strengthens Parallax's SCF Build & Drips Wave Positioning:**
   - Adding **Chainlink's live Stellar Mainnet Data Feeds proxy** (`CDQB…2ZLZ`) + **OpenZeppelin Soroban RWA / `AUTH_REQUIRED` compliance readiness** directly lifts Stellar-native protocol depth (`D1`, `D3`, `D4`) and aligns tightly with SDF's top 2027 institutional RWA priority.
   - Showing a clean **two-tier architecture** (Instant Permissionless DEX tier + Opt-in Regulated 1:1 DTC-Backed tier) answers institutional and SCF committee questions about regulatory sustainability, corporate actions, and U.S./global compliance.
5. **Protects Parallax Legally:**
   By using Way 2 partners (Dinari / Alpaca) as the **regulated broker-dealer and transfer agent of record**, Parallax stays strictly a **non-custodial Stellar routing & portfolio interface** rather than taking on broker-dealer or custody licensing obligations itself.

---

## 4. Critical Trade-Offs & Guardrails (Read Before Approving!)

Implementing DTCC/Way-2 rails introduces real product and operational trade-offs that must be kept cleanly separated from Parallax's current live experience:

| Risk / Trade-Off | Why It Matters for Parallax | Required Guardrail |
|---|---|---|
| **KYC & Wallet Whitelisting vs. Instant 1-Sig UX** | Parallax's current edge is zero-KYC, 1-signature Stellar → stock execution in 36 seconds. DTCC DTS and Way 2 partners (Dinari, Alpaca) **require user KYC + wallet whitelisting** for real-money mint/redeem. | **Never replace the instant DEX flow.** Expose DTCC/Way-2 rails as an explicit, opt-in **"Regulated (1:1 DTC-Backed · KYC Required)"** tier on The Shelf and Buy card, while keeping Base/Solana/Robinhood instant routes intact. |
| **Company / KYB & Legal Fee Structure** | Moving any Way 2 partner from Sandbox to Production requires a registered business entity (LLC/Corp), KYB, geofencing, and legal review so Parallax's fee model doesn't trigger broker-dealer registration. | Keep Way 2 strictly in **Sandbox / Read-Only Market Data** mode until entity formation + legal sign-off are done. Never present Sandbox tokens as live Mainnet (honesty rule). |
| **Permissioned Token Traps in Soroban Contracts** | An `AUTH_REQUIRED` or frozen ERC-3643/SAC token can revert mid-fill or freeze a contract's vault balance (`ParallaxBook` or `ParallaxAgentVault`), stranding orders or breaking invariants. | Add explicit `compliance_mode` metadata in `WrapperRegistry`, pre-flight `is_authorized` / `is_frozen` checks before locking USDC, and **never hold regulated tokens inside `ParallaxAgentVault`** (deliver directly to the owner's whitelisted wallet, just as `delivery_recipient` already does). |
| **Scope Creep vs. Stage 2 & Agent Vault Priorities** | Parallax's immediate highest-ROI milestones are still Stage 2 Mainnet hardening (multisig + 48h timelock, Base `ParallaxCctpHookReceiver`, blocking Scout CI, Wallets Kit v2, 5+ outside Mainnet wallets) and finishing `ParallaxAgentVault` Step 1–2. | Sequence DTCC work into **small, self-contained phases** that don't block Stage 2 or `feat/agent-vault`. |

---

## 5. Proposed Phased Implementation Plan (Draft — Awaiting Your Review)

### Phase A — Zero-Cost, Zero-KYB Stellar-Native DTCC Readiness *(Can start immediately, $0)*
1. **Chainlink Mainnet Oracle Adapter (`contracts/soroban/crates/oracle`):**
   - Wire a read adapter to Chainlink's live Stellar Mainnet Data Feeds proxy (`CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ`) by 32-byte `data_id` as an institutional feed alongside Reflector SEP-40.
2. **Regulated RWA Readiness in `WrapperRegistry`, `ParallaxBook`, and `ParallaxAgentVault`:**
   - Extend `Wrapper` metadata with compliance flags (`requires_auth: bool`, `compliance_registry: Option<Address>`, `cusip: Option<BytesN<9>>`, `backing: Tracker | DtcBacked`).
   - Add pre-flight eligibility/trustline checks and a Testnet test suite using an **OpenZeppelin Soroban RWA / `AUTH_REQUIRED` SAC** test token to prove Parallax handles whitelisting, freeze, and clawback safely without stranding user USDC.
3. **Ondo Stocks Read-Only Weighing on The Shelf (`apps/web/lib/server/shelf.ts`):**
   - Add verified Ondo Solana/Base stock tokens to `@parallax/registry` so The Shelf compares real-share pricing across **Base (`*c`), Solana (`xStocks`), Solana/Base (`Ondo`), Robinhood (`RHJ`), and Binance (`bStocks`)**.

### Phase B — Way 2 Sandbox Integration via Swappable Custody Adapter *(Free Sandbox, $0)*
1. **Define `CustodyConversionAdapter` Interface (`apps/web/lib/server/custody/`):**
   - Clean DTCC-aligned lifecycle: `createEntity`, `startKyc`, `getKycStatus`, `whitelistWallet`, `quoteOrder`, `submitMintOrder`, `submitRedeemOrder`, `listCorporateActions`, `reconcileReceipt`.
2. **Build Dinari Sandbox Adapter (`partners.dinari.com`):**
   - Connect to Dinari's free Sandbox API (Base Sepolia / testnet faucet) for end-to-end testing of:
     - KYC + Base wallet whitelisting
     - Stellar Testnet USDC → Base Sepolia CCTP V2 → Dinari Sandbox `dShares` order
     - Corporate actions & dividend webhook ingestion into `/app/agent` / `/verify` receipts (clearly badged `Sandbox`).
3. **Upgrade Receipts to `LedgerScan`-Style Proof Format:**
   - Include `backingModel`, `cusip`, `issuerTermsUrl`, `corporateActionsApplied`, and `complianceStatus` alongside Stellar tx hash, Circle Iris attestation, and destination delivery tx.

### Phase C — Production Regulated Launch & H1 2027 Stellar DTS *(Post-Entity & KYB)*
1. **Entity + KYB + Legal Review:** Form operating entity, confirm technology-interface fee structure with counsel, complete Dinari Production KYB (Base Mainnet `dShares` for 85+ Reg S countries + eligible U.S. users).
2. **Alpaca ITN / DTCC DTS on Stellar (H1 2027):** Apply to Alpaca Tokenization (`alpaca.markets/tokenization`) or a DTS Stellar participant so Parallax can route Stellar USDC directly into **native Stellar DTS equities/ETFs/Treasuries** inside `ParallaxBook` and `ParallaxAgentVault` with **zero cross-chain bridge** — completing Stage 4 of [ROADMAP.md](../ROADMAP.md).

---

## 6. Implementation Status & Exact Soroban Handoff Spec (for Claude)

### Implemented & Verified — Full 4-Pillar Dual-Lane Architecture (2027-01-02)
- **Pillar 1B — Lane 2 Soroban Contracts (`wasm32v1-none`, `soroban-sdk 30.0.0`, `stellar 30.0.1`):**
  - `contracts/soroban/crates/dvp-router/` (`ParallaxDvpRouter` — **16,599 B**, sha256 `12b76a13…f49e`, 16 exports): Zero-custody atomic `execute_dvp_buy` (`buyer USDC <-> maker DTC Equity/ETF/Treasury`, direct wallet-to-wallet transfers, ShareFloor + max-price guard, `AUTH_REQUIRED` / Soroban ERC-3643 `ComplianceRegistryClient::is_verified` gate), 24/7 collateral mobility `execute_dvp_swap` (`T-Bill <-> Equity`), and 2-step `propose_admin` / `accept_admin`.
  - `contracts/soroban/crates/oracle/src/lib.rs` (`ParallaxOracle` — **16,144 B**, sha256 `64520da9…2433`, 13 exports): Additive Chainlink Stellar Mainnet proxy (`CDQBHEUG…2ZLZ`) adapter (`configure_chainlink_feed`, `chainlink_feed`, `chainlink_price` with `I256` conversion and fail-closed staleness/positivity guards).
  - `contracts/soroban/crates/registry/src/lib.rs` (`WrapperRegistry` — **14,851 B**, sha256 `7486a0fd…42b9`, 20 exports): Additive `AssetClass` (`Equity | Etf | Treasury`), `RwaWrapperMeta` (`requires_auth`, `cusip`, `compliance_registry`), `set_rwa_meta`, `rwa_meta`, and `is_eligible`.
  - `.github/workflows/ci.yml`: Added `parallax_dvp_router.wasm` to the 128 KB size-gate loop.
- **Pillar 2 & 3 — DTS Registry, Dual-Lane Router, Chainlink & DvP SDK Clients:**
  - `packages/registry/src/dts.ts`: `DTS_TARGET_CATALOG` covering 7 Equities, 2 ETFs (`SPY`, `QQQ`), and 2 U.S. Treasuries (`UST3M`, `UST2Y`) + deterministic `selectExecutionLane()` (routes Lane 2 only when `NEXT_PUBLIC_ENABLE_STELLAR_DTS=true`, live 56-char SAC exists, and wallet is DTC-authorized; otherwise Lane 1 CCTP with zero KYC wall).
  - `packages/registry/src/stellar.ts` & `packages/registry/src/ondo.ts`: Live `CHAINLINK_STELLAR_MAINNET` proxy + 6 verified Ondo Solana Token-2022 stocks (`NVDAon`..`QQQon`) with CUSIPs.
  - `packages/stellar-sdk/src/contracts/chainlink_feed.ts` & `dvp_router.ts`: `ChainlinkStellarFeedClient` (live-tested against Stellar Mainnet `BTC/USD`) and `ParallaxDvpRouterClient` (`buildDvpBuyOp`, `buildDvpSwapOp`, `encodeCusip9`, `checkEligible`).
- **Pillar 3 & 4 — Isolated Custody Adapter, `LedgerScan` Receipts & Feature-Flagged API (NO KYC):**
  - `apps/web/lib/server/custody/` (`adapter.ts`, `dinari.ts`, `receipt.ts`, `index.ts`): `CustodyConversionAdapter` (`targetMarket: 'US_AND_GLOBAL'`, `kycMode: 'DEFERRED'`), `DinariSandboxAdapter` (fail-closed `NOT_CONFIGURED` when keys unset, sandbox-only lock), and tamper-evident `InstitutionalOrderReceipt` (`parallax.receipt.v1`).
  - `apps/web/app/api/custody/route.ts` & `.env.example`: Read-only `GET /api/custody` (dual-lane preview `?action=route`, Dinari Sandbox proxy `?action=stocks|splits|market_hours`), `NEXT_PUBLIC_ENABLE_STELLAR_DTS=false`, `NEXT_PUBLIC_STELLAR_DVP_ROUTER_ID=`, and optional Dinari Sandbox env vars.

### Live Stellar Testnet Verification (2027-01-02)
- **`ParallaxDvpRouter`**: `CALF3AAJZKGR6MNEZB4YAU7F4WIAOL4LBOT57N5T5JXHTCWTAQXZ5DXV` (deploy tx `3032b9fe59b98cdba12fdac8ae94e88c30136b135a3e26cc6931ebac20f11281`, wasm `12b76a13…f49e`, 16,599 B)
  - Live atomic DvP buy (`0.50 USDC <-> 0.0034 pNVDA`, `DvpSettled`, `dvp_id=1`, zero router custody): `e06e785a92caa062fd62f44eb76f1f1c444f100bf85f2fcd039645121b5953b8`
  - Live 24/7 collateral swap (`0.0010 pNVDA <-> 0.0006 pAAPL`, `CollateralSwapped`, `dvp_id=2`, zero router custody): `d9d60e71961a3b6d8af0d162c8e4a0179d0276a1909a51248de2cebdea952521`
- **`ParallaxOracle` (Testnet P30)**: `CDJLRUJIKHPMUQ5EK3HUBYS2NJMP7PYKPFGSQ5DHQPAFU2GLIBISLQ46` upgraded (`891c7054…0672`, wasm `64520da9…2433`, 16,144 B)
- **`WrapperRegistry` (Testnet)**: `CCMRGJKG2OCHEK47CIWYDEMJIEXGFGZR3MSHCC3JFQSJ3AM55II5ZIZ4` upgraded (`a9c48239…c27f`, wasm `7486a0fd…42b9`, 14,851 B); `set_rwa_meta(pNVDA)` verified (`b821fc4f…dae9`)

### Day-1 H1 2027 Config-Flip Runbook
1. `ParallaxDvpRouter` is already live and smoke-tested on Stellar Testnet; hold Stellar Mainnet deploy until 2-of-3 multisig + external audit + H1 2027 live DTCC Stellar SACs.
2. When DTCC/SDF publish Stellar DTS SAC addresses in H1 2027: add each asset's SAC `C…`, issuer `G…`, `CUSIP`, and Chainlink `data_id` to `packages/registry/src/dts.ts` + `WrapperRegistry` + `ParallaxDvpRouter`, then flip `NEXT_PUBLIC_ENABLE_STELLAR_DTS=true`.

### User Decisions Locked In (2027-01-02)
1. **Scope:** Full 4-pillar dual-lane architecture + Phase A & Phase B built cleanly alongside live Lane 1.
2. **KYC:** Deferred (`kycMode: 'DEFERRED'`); zero KYC walls on Lane 1 or Sandbox.
3. **Web production target market:** Global + U.S. (`US_AND_GLOBAL`).
