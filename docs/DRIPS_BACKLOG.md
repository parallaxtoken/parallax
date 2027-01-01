# Parallax: Contributor Backlog for Stellar Wave

These are the issues we offer to Stellar Wave contributors. Each one is a single pull request, names the files to change, and says how we will check it. They follow the stages in [ROADMAP.md](../ROADMAP.md).

*Last updated: 2027-01-01*

## Before you start

- The live product is on Stellar Mainnet and uses real money. **Every issue here can be built and tested without spending any**: use Stellar Testnet, the Testnet CCTP sandbox in [AGENTS.md](../AGENTS.md), or the unit tests.
- Contracts use `soroban-sdk` 30.0.0 and build for `wasm32v1-none`. A pull request that changes the SDK version will not be merged.
- One issue per pull request. CI must pass: `cargo test --workspace` for contracts, and `pnpm test:hygiene` plus the web type check for the app.
- Ask in the issue before starting, and say which approach you plan to take.

## Points

| Level | Points | Label |
|---|---:|---|
| Trivial | 100 | `trivial-100` |
| Medium | 150 | `medium-150` |
| High | 200 | `high-200` |

---

## Stage 2: Safe and reachable everywhere

### A1. Show each issuer's terms and country limits before a purchase (Medium, 150)
- **Why:** Parallax routes to stock tokens issued by others. Each issuer decides which countries it serves, and a buyer must see that before paying.
- **Files:** `apps/web/components/CrossChainBuyClient.tsx`, a new `apps/web/lib/issuers.ts`
- **Accepted when:**
  - Every stock on every network shows its issuer's name, a link to the issuer's terms, and the issuer's stated country limits above the Buy button.
  - A unit test fails if a listed stock token has no issuer entry.
  - The text is taken from the issuer's own published terms, with the link beside it.

### A2. Add money through a Stellar anchor, Testnet first (High, 200)
- **Why:** In many countries, people reach USDC on Stellar through anchors. Letting them add money without leaving the app removes the hardest step.
- **Files:** a new `apps/web/lib/anchor.ts`, a new `apps/web/components/AddMoney.tsx`, `apps/web/lib/stellarWallet.ts`
- **Accepted when:**
  - On Stellar Testnet, with `testanchor.stellar.org`, the app reads the anchor's `stellar.toml` (SEP-1), signs in with the connected wallet (SEP-10), opens the interactive deposit (SEP-24), and shows the deposit's status until it completes.
  - Unit tests cover each step with recorded responses.
  - No Mainnet anchor is enabled in this pull request. We will choose Mainnet anchors separately.

### A3. Accept Protocol 30 `W` addresses (Medium, 150)
- **Why:** Protocol 30 added muxed contract addresses (CAP-84), which begin with `W`. Code that checks for `G`, `M` or `C` only will reject them.
- **Files:** every place the app or SDK checks a Stellar address; search `apps/web/lib` and `packages/stellar-sdk/src` for `StrKey`.
- **Accepted when:**
  - A shared helper accepts `G`, `M`, `C` and `W` addresses where each is valid, and rejects the rest.
  - Tests cover one valid and one invalid address of each kind.
  - Fields that must be a plain account, such as a payout destination, say so in their error message.

### A4. Support more Stellar wallets with Wallets Kit v2 (Medium, 150) — replaces [issue 5](https://github.com/parallaxtoken/parallax/issues/5)
- **Files:** `apps/web/lib/stellarWallet.ts`, `apps/web/components/StellarWalletProvider.tsx`, `apps/web/package.json`
- **Accepted when:**
  - Freighter, LOBSTR, xBull and Albedo connect through `@creit-tech/stellar-wallets-kit` v2 (`defaultModules()` and `authModal()`).
  - A wallet on the wrong network shows a clear warning and cannot sign.
  - The buy and sell pages work with each wallet on Testnet; record which ones you tested in the pull request.

### A5. Testnet mode for the buy page (Medium, 150)
- **Why:** Contributors and new users need to try a purchase without real money.
- **Files:** `apps/web/components/CrossChainBuyClient.tsx`, `apps/web/lib` network configuration
- **Accepted when:**
  - A switch, off by default, moves the buy page to Stellar Testnet and the Testnet `ParallaxCctpEntry` sandbox listed in [AGENTS.md](../AGENTS.md).
  - Every screen in Testnet mode is marked "Testnet" and cannot reach a Mainnet contract.
  - A test checks that Testnet mode never uses a Mainnet contract ID or network passphrase.

### A6. Translations: Spanish first, then French (Medium, 150 each)
- **Why:** Many people who find US stocks hardest to buy read Spanish or French first.
- **Files:** `apps/web/app/layout.tsx`, the home, buy and sell pages, new message files under `apps/web/messages/`
- **Accepted when:**
  - The first pull request moves all user-facing text on the home, buy and sell pages into `en` and `es` message files, with a language switch. A second pull request adds `fr` the same way.
  - A test fails if any language file is missing a key that `en` has.
  - A native speaker has reviewed the translation; say who in the pull request. Unreviewed machine translation will not be accepted.

### A7. Usage page built from contract events (Medium, 150)
- **Files:** a new `apps/web/app/app/usage/page.tsx`, a new `apps/web/lib/usage.ts`
- **Accepted when:**
  - The page counts distinct wallets, completed purchases and USDC value from `ParallaxCctpEntry` events read through Stellar RPC `getEvents`.
  - Team wallets, listed in one file, are excluded and the list is shown on the page.
  - A script recounts the same numbers from RPC and matches the page.

### A8. Fuzz tests for the live purchase contract (High, 200) — replaces [issue 12](https://github.com/parallaxtoken/parallax/issues/12)
- **Files:** `contracts/soroban/crates/cctp-entry/`, a new `contracts/soroban/crates/cctp-entry/fuzz/`
- **Accepted when:**
  - Fuzz or property tests on `soroban-sdk` 30.0.0 check that `ParallaxCctpEntry` keeps only its fee and rounding dust, and that the fee charged is always the largest of the percentage fee (`fee_bps`), the minimum fee and the forwarding fee, without overflow.
  - The fuzz run builds and runs for 60 seconds in CI without a failure.
  - No new Scout workflow; the existing `scout.yml` stays the only one.

### A9. Error messages for contract failures (Trivial, 100) — [issue 4](https://github.com/parallaxtoken/parallax/issues/4)
Keep as written.

### A10. Phone accessibility check on the buy page (Trivial, 100)
- **Files:** `apps/web/components/CrossChainBuyClient.tsx` and the components it uses
- **Accepted when:** a Lighthouse mobile run of the buy page scores 90 or more for accessibility, with the report attached to the pull request, and every button and field has a readable label.

---

## Stage 3: Trade through Stellar

These use the Testnet contracts `ParallaxBook`, `WrapperRegistry` and `ParallaxOracle`.

| Issue | Level | Status |
|---|---|---|
| [1](https://github.com/parallaxtoken/parallax/issues/1): exact `env.auths()` checks for `WrapperRegistry` admin functions | Trivial, 100 | Keep |
| [2](https://github.com/parallaxtoken/parallax/issues/2): TTL tests for `WrapperRegistry` storage | Trivial, 100 | Keep |
| [3](https://github.com/parallaxtoken/parallax/issues/3): show live share multipliers | Trivial, 100 | Keep; check the panel it names still exists |
| [6](https://github.com/parallaxtoken/parallax/issues/6): cancel an order from the app | Medium, 150 | Keep |
| [7](https://github.com/parallaxtoken/parallax/issues/7): generated `contract.Client` bindings | Medium, 150 | Keep |
| [8](https://github.com/parallaxtoken/parallax/issues/8): fork test with Testnet Circle USDC | Medium, 150 | Covered by pull request 17; close when it merges |
| [9](https://github.com/parallaxtoken/parallax/issues/9): Soroswap adapter | High, 200 | Keep |
| [10](https://github.com/parallaxtoken/parallax/issues/10): live Reflector price feed | High, 200 | Keep |
| [11](https://github.com/parallaxtoken/parallax/issues/11): fee-sponsored order placement through OpenZeppelin Relayer | High, 200 | Keep |

### B1. Fill a Testnet order end to end (High, 200)
- **Files:** a new `scripts/testnet/fill_order.ts`, `docs/` for the write-up
- **Accepted when:** the script places a `ParallaxBook` order on Stellar Testnet, fills it through the Testnet CCTP sandbox, and the stock test token arrives on Base Sepolia; the transaction links are in the pull request.

---

## Not offered to contributors

These need the maintainer's keys or real money, so we do them ourselves: the multi-signature admin, the upgrade delay, Mainnet deployments, Mainnet round trips on Solana and BNB Chain, and the audit.
