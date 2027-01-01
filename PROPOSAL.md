# Stellar Community Fund (SCF) Build Proposal: Parallax

**Project:** Parallax: buy and sell tokenized US stocks from a Stellar wallet  
**Applicant:** `warlock-netizen` (Parallax Protocol)  
**Track:** SCF Build, Open Track  
**Funding ask:** \$50,000 USD across 3 milestones (4 months)  
**Status:** Live on Stellar Mainnet  
**Live app:** [https://web-mu-rosy-80.vercel.app](https://web-mu-rosy-80.vercel.app)  
**Code (open source, MIT):** [https://github.com/parallaxtoken/parallax](https://github.com/parallaxtoken/parallax)

---

## 1. Summary

Most tokenized US stocks trade on other networks. A Stellar user who wants one has to bridge funds, hold a second network's coin for gas, find a market, and then repeat all of it to get back.

Parallax turns that into one purchase. The user pays in USDC or XLM and signs once in their Stellar wallet. A Soroban contract swaps XLM to USDC where needed and burns it through Circle CCTP V2, and the stock token arrives in the user's wallet on the destination network. Selling pays USDC or XLM back to their Stellar wallet.

It is built for anyone with a Stellar wallet, wherever the stock's issuer serves them, and matters most where buying US stocks is hard today. Services such as MoneyGram, Yellow Card and Onafriq already move local money into USDC on Stellar in many countries; Parallax turns that USDC into US stocks and back.

The product works today. This grant pays for what it needs before the public should rely on it: **shared control of the contract, delivery that does not pass through our server, and proof that people other than the team use it.**

---

## 2. What is live today

| Component | Status | Proof |
|---|---|---|
| `ParallaxCctpEntry` v2: one-signature purchase in USDC or XLM | Stellar Mainnet | [Contract](https://stellar.expert/explorer/public/contract/CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3), [v2 upgrade](https://stellar.expert/explorer/public/tx/112ba8bf6adc997001a13bc17c78187ff5073118ad287b62c5e7ea1ed5061642) |
| XLM to USDC inside the same transaction, through Aquarius | Stellar Mainnet | [20 XLM purchase](https://stellar.expert/explorer/public/tx/b86a79c7b7c7cd91f898c726f23be8a7043eed26b77ba04da9db19c8727f0d84) |
| Buy and sell on Base | Full round trip completed | [Evidence](EVIDENCE.md) |
| Buy and sell on Robinhood Chain | Full round trip completed 2027-01-01 | [Buy](https://stellar.expert/explorer/public/tx/fee993ec307f9ba6d17f0b5bcd405b21929639c63c24cd015a42f7d4b4463ea9), [XLM paid back](https://stellar.expert/explorer/public/tx/889e496e89cdb2c24a510b8356ec8c1ebdc5c646a8e0f0c3c2b27534017f91e3) |
| Buy and sell on Solana and BNB Chain | Built; no Mainnet round trip from Stellar recorded yet | Milestone 2 |
| `ParallaxBook` standing orders, `WrapperRegistry`, `ParallaxOracle` | Stellar Testnet only | [`.deployments/testnet.json`](.deployments/testnet.json) |

### Where we are starting from

- **Usage is at the proving stage.** The contract's order counter read 6 on 2027-01-01. The four purchases made since 2026-12-24 all came from one team wallet.
- **Control is centralised.** One admin key can pause or replace the Stellar contract.
- **Delivery is not fully non-custodial.** Circle mints USDC to a server-held settler wallet, which swaps it for the user's stock. See [SECURITY.md](SECURITY.md).
- **There has been no third-party audit.** The CoinFabrik Scout scan runs in CI but does not block a change, because of a fault in the upstream action.

The milestones below address each of these.

---

## 3. Why Stellar

- **The purchase is a Soroban contract call.** The XLM swap, the fee and the Circle burn happen in one transaction that either completes or reverts.
- **It works from XLM alone.** A wallet with no USDC trustline can still buy.
- **It gives Stellar USDC and XLM a new use.** Each purchase starts on Stellar, and sale proceeds return there.
- **Other apps can build on it.** The contracts, the TypeScript SDK (`@parallaxtoken/stellar-sdk`) and the MCP server are open source.
- **It leads to stocks on Stellar.** Standing orders already run on Stellar Testnet, and when regulated stock tokens are issued on Stellar, Parallax can trade them there directly. [ROADMAP.md](ROADMAP.md) sets out the stages; they are not part of this funding request.

---

## 4. Budget (\$50,000)

Third-party audit fees are not included; we will apply to the SDF Soroban Audit Bank for those. No funds are requested for marketing, token incentives or community education.

| Work area | Milestone 1 | Milestone 2 | Milestone 3 | Total |
|---|---:|---:|---:|---:|
| **Contract security and admin controls** | \$11,000 | \$0 | \$5,000 | \$16,000 |
| **Delivery without a server-held wallet** | \$0 | \$12,000 | \$4,000 | \$16,000 |
| **Wallet support, SDK and monitoring** | \$4,000 | \$3,000 | \$3,000 | \$10,000 |
| **Audit fixes and release hardening** | \$0 | \$0 | \$8,000 | \$8,000 |
| **Total** | **\$15,000** | **\$15,000** | **\$20,000** | **\$50,000** |

---

## 5. Milestones

### Milestone 1: Shared Control and Enforced Security Checks (Month 1, \$15,000)

**Deliverables**
- Move the `ParallaxCctpEntry` admin to a multi-signature Stellar account (at least 2 of 3 signers).
- Add a 48-hour public delay to contract upgrades. Emergency pause stays immediate.
- Make static analysis block a change when it finds a high or critical issue.
- Add fuzz and property tests for the fee, rounding and XLM swap paths in `ParallaxCctpEntry`.
- Publish the v2 purchase builders in `@parallaxtoken/stellar-sdk`; npm still has 0.1.0.

**Accepted when**
- The admin account's signers and thresholds are visible on Stellar Mainnet, and no single signer can upgrade the contract.
- An upgrade attempted before the delay ends is rejected by a committed test.
- A test change containing a known high-severity issue fails CI.
- The new SDK version is on npm and its example builds a Mainnet purchase.

### Milestone 2: Delivery Without a Server-Held Wallet (Months 2 to 3, \$15,000)

**Deliverables**
- Deploy `ParallaxCctpHookReceiver` on Base, so Circle mints to a contract that holds the buyer's minimum share amount and refund right. The contract and its tests are already in the repository.
- Send the matching instruction from `ParallaxCctpEntry` and switch Base purchases to this path.
- Complete a Mainnet round trip from Stellar on Solana and on BNB Chain, or remove that network from the app until it works.
- Support more Stellar wallets through Stellar Wallets Kit v2.

**Accepted when**
- A Mainnet Base purchase is delivered with no USDC passing through a Parallax-held wallet.
- A purchase that misses its minimum is refunded to the buyer on Mainnet without our server.
- Transaction links for each supported network are in [EVIDENCE.md](EVIDENCE.md).

### Milestone 3: Audit Fixes and Real Usage (Month 4, \$20,000)

**Deliverables**
- Fix every critical, high and medium finding from the audit, each with a regression test. If no Audit Bank slot is available by month 4, this part waits for the audit and we will say so.
- Publish uptime and failed-delivery monitoring, with an incident guide.
- Publish a usage page built only from contract events.

**Proposed On-Chain Targets** (within 60 days of Milestone 2)

| Target | Today | Goal |
|---|---:|---:|
| Distinct Stellar wallets that completed a purchase | 1 known (team) | 100 |
| Completed purchases | At most 6 | 250 |
| USDC value of purchases | Small test amounts | \$50,000 |

Anyone can check these from the `CrossChainStockInitiatedV2` events of the contract. Team wallets will be listed publicly and excluded from the results.

---

## 6. Maintenance Fix-Log & Regression Invariants

### Live purchase contract

These rules are tested in `contracts/soroban/crates/cctp-entry/src/test.rs`.

| Rule | Test |
|---|---|
| The contract keeps only its fee and rounding dust, never the buyer's principal | `test_xlm_to_usdc_and_cctp_cross_chain_stock_buy_zero_custody`, `test_one_sig_v2_usdc_and_xlm_both_approaches_zero_custody` |
| A malformed recipient or a zero minimum share amount is rejected | `test_rejects_bad_evm_recipient_shape_and_zero_min_shares` |
| Admin actions and purchases need the exact expected signatures | `test_exact_auth_tree_for_admin_and_user_cctp_burn` |

### Standing orders (Testnet)

`ParallaxBook` lets a user sign an order in real shares instead of tokens, so a stock split or dividend cannot quietly shrink what they receive. It is **not part of this funding request**. These rules are kept under regression tests in `contracts/soroban/crates/book/src/test.rs`:

| Invariant | Description | Verification |
|---|---|---|
| **T1: Non-Custodial Residual** | `ParallaxBook` holds no USDC or stock tokens between transactions. | `test_buy_fill_with_live_oracle_share_floor_and_zero_residual` asserts contract balance == 0. |
| **T2: Share Floor Guarantee** | A fill never delivers fewer real shares than `order.limit`. | `test_buy_reverts_when_share_floor_not_met` asserts `ShareFloorNotMet`. |
| **T3: Live Multiplier Authority** | The keeper cannot supply its own multiplier; it is read from the SEP-40 Oracle in the same transaction. | `test_live_sep40_oracle_multiplier_and_staleness_checks` |
| **T4: Pause Fail-Safe** | Pausing stops both new orders and fills. | `test_pause_and_expired_order_guards` asserts `Err(Ok(ParallaxError::Paused))`. |
| **T8: Exactly-Once Fill** | An order moves `Open -> Filled` before any external call, so a replay reverts. | `test_buy_fill_with_live_oracle_share_floor_and_zero_residual` asserts `OrderNotOpen`. |
| **T10: Offline Verifiability** | Anyone can check a fill from ledger events. | `test_place_cancel_exact_auths_events_and_ttl` and the `/verify` offline verifier. |

---

## 7. Assets and regulation

- Parallax does not issue stocks. It routes to tokens issued by others, which are certificates or tracker tokens, not shares. Each issuer's terms and country restrictions apply.
- Regulated Stellar assets that use `AUTH_REQUIRED`, such as Franklin Templeton's `BENJI`, need the issuer's approval before a contract can hold them. Parallax does not claim support for any until that approval is visible on-chain.

---

## 8. Team and open-source commitment

- **Lead maintainer:** `warlock-netizen`
- **Repository:** [https://github.com/parallaxtoken/parallax](https://github.com/parallaxtoken/parallax)
- **License:** MIT for the contracts, SDK, keeper and web app.
- **Contributors:** scoped issues are open in the repository, and [CONTRIBUTING.md](CONTRIBUTING.md) explains how to take one.

The longer plan is in [ROADMAP.md](ROADMAP.md).
