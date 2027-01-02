# Threat model

What Parallax protects, who might attack it, and which test shows each attack fails. Every test named here runs in CI (`cargo test --workspace` in `contracts/soroban`). Trust roles per actor are in [`SECURITY.md`](SECURITY.md); contract properties are in [`INVARIANTS.md`](INVARIANTS.md).

Last reviewed: 2027-01-02.

## Assets

| Asset | Where it lives |
| :--- | :--- |
| Buyer's USDC and XLM | The buyer's own Stellar wallet until the one transaction that spends it |
| Agent Vault owner's USDC | The owner's own `G…` wallet; the vault holds only a spending limit (Testnet) |
| Router inventory | Tokens held by `ParallaxRouter` for swaps |
| Accrued fees | USDC held by `ParallaxCctpEntry` until the admin withdraws it to the fixed fee wallet |
| Delivery wallet | Stored on-chain in the Stellar transaction; the settler reads it from there |
| Admin keys | One key per contract today (see [Known gaps](#known-gaps)) |

## Actors

| Actor | Assumed ability |
| :--- | :--- |
| Stranger | Can call any public function and sign as themselves |
| AI agent | Holds a mandate from one owner; may be compromised or prompted to misbehave |
| Keeper | Anyone; triggers due plans and fills |
| Front-runner | Watches Circle messages and the mempool, submits first |
| Admin | Holds the contract admin key |
| Price feed | SEP-40 oracle that may be stale, wrong, or dated in the future |
| Circle CCTP, Aquarius, destination DEXs | External; trusted for their own correctness only |

## Trust boundaries

1. **Wallet → contract.** Every spend needs the spender's own `require_auth` for that exact call.
2. **Contract → contract.** The vault authorises only the one order's transfers (`authorize_as_current_contract`); the router pays out only to its configured caller.
3. **Stellar → other networks.** Circle CCTP V2 burn and mint. The delivery wallet is fixed on Stellar before the burn.
4. **Chain → server.** The settler and XLM relayer are server wallets. This boundary is custodial today.

## Attacks and the tests that cover them

### Signatures and admin power

| Attack | Defence | Test |
| :--- | :--- | :--- |
| Stranger calls an admin function of the purchase contract (pause, domains, fees, admin hand-over, upgrade) | `require_admin` on each | `cctp-entry: a_stranger_cannot_change_anything` |
| Admin call accepted with a broader signature than needed | Exact auth tree checked, one entry, no sub-calls | `cctp-entry: each_admin_change_needs_exactly_the_admin_and_is_announced`, `router: admin_calls_need_exactly_the_admin`, `registry: every_admin_call_needs_exactly_the_admin_signature_and_emits_its_event`, `oracle: admin_calls_have_exact_auth_and_events`, `agent-vault: admin_changes_need_exactly_the_admin_and_are_announced` |
| Silent admin change (pause, admin hand-over, route settings) | Each emits an event; tests compare the exact event XDR | same tests as above |
| Old admin keeps power after a hand-over | New admin is the only signer accepted | `cctp-entry: each_admin_change_…`, `agent-vault: admin_changes_…` |
| Stranger posts prices or takes over the oracle or registry | `require_admin` | `oracle: a_stranger_cannot_post_prices_or_take_over`, `registry: a_stranger_cannot_call_any_admin_function` |
| Stranger changes vault limits, pause or admin | `require_admin` | `agent-vault: a_stranger_cannot_change_limits_pause_or_admin`, `only_the_admin_sets_limits_and_hands_over_admin` |

### Router inventory

| Attack | Defence | Test |
| :--- | :--- | :--- |
| Anyone calls `execute_route` and takes router inventory without paying | Only the configured route caller (the order book) may call it; fails closed when none is set. Fixed 2027-01-02 | `router: nobody_can_take_inventory_through_execute_route` |
| Rounding pays out more than was paid in | Integer division rounds toward the router | `router: a_round_trip_never_gains` (randomized), fuzz target `router_swap` |
| Dust swap sends a zero transfer or a swap below the floor | Refused before money moves | `router: bad_swaps_are_refused_before_any_money_moves`, `reverse_stock_burn_to_xlm_and_usdc_to_xlm_enforces_slippage_floor` |
| Swap signed for one amount, executed for another | User signs the exact call and exact token transfer | `router: a_swap_is_signed_by_the_user_for_exactly_the_amount_moved` |

### Purchase contract (`ParallaxCctpEntry`, Mainnet)

| Attack | Defence | Test |
| :--- | :--- | :--- |
| Fee math loses or creates stroops | `fee + net_burned + remainder == amount`, burn in whole 6-decimal units | `cctp-entry: every_quote_accounts_for_every_stroop` (2,000 random cases), fuzz target `quote` |
| Forwarding fee above the domain ceiling or above 10% of the burn | Refused | same tests |
| Bad domain settings (own domain, negative or oversized forwarding fee) | Named errors | `cctp-entry: bad_admin_settings_are_refused_with_named_errors` |
| Bad delivery wallet shape or zero minimum shares | Refused | `test_rejects_bad_evm_recipient_shape_and_zero_min_shares` |
| Contract keeps buyer funds | Only fees and sub-unit dust stay | `test_xlm_to_usdc_and_cctp_cross_chain_stock_buy_zero_custody`, `test_one_sig_v2_usdc_and_xlm_both_approaches_zero_custody` |

### Agent Vault (Testnet)

| Attack | Defence | Test |
| :--- | :--- | :--- |
| Agent spends past the order cap, daily cap or order count | Checked on every order | `agent-vault: an_agent_never_spends_past_the_mandate` (random order sequences across days), `mandate_rules_are_enforced` |
| Agent grants itself a mandate or changes its rules | Only the owner signs `grant_mandate` | `agent-vault: a_mandate_is_signed_only_by_its_owner_and_is_announced`, `owner_signs_mandates_and_controls_the_spending_limit` |
| Vault keeps owner USDC between orders | Pulls exactly one order, checks its own balance unchanged | `an_agent_never_spends_past_the_mandate`, `rounding_remainder_goes_back_to_the_owner` |
| Agent buys at a bad price or an unlisted stock | Owner price ceiling per stock | `price_guard_uses_the_stricter_of_owner_and_agent`, `mandate_rules_are_enforced` |
| Fee above the owner's ceiling | Refused | `fee_above_the_owners_limit_is_refused`, `each_order_passes_circles_current_fee_within_the_owners_ceiling` |
| Large order slips through | Waits for the owner; expires; stops if the agent is revoked | `large_orders_wait_for_the_owner`, `pending_orders_expire_and_stop_with_a_revoked_agent` |
| Keeper runs a plan early or twice | Once per interval, no catch-up | `auto_invest_plan_runs_once_per_interval_with_no_signature`, `a_plan_cannot_spend_past_the_owners_limit` |
| One owner's spending affects another | Separate state per owner | `owners_balances_are_separate` |

### Prices (`ParallaxOracle`, `WrapperRegistry`)

| Attack | Defence | Test |
| :--- | :--- | :--- |
| Stale or diverging feeds | Median guard drops stale feeds and halts on divergence | `oracle: multi_oracle_median_guard_computes_median_filters_stale_and_halts_divergence` |
| Price dated in the future never goes stale | Future timestamps refused on write and skipped on read. Fixed 2027-01-02 | `oracle: bad_prices_and_guard_settings_are_refused`, `guard_ignores_future_dated_feed_reads` |
| Feed missing or broken | Reads fail closed | `registry: oracle_reads_fail_closed` |
| Storage expires and a wrapper disappears | TTL extended past the threshold | `registry: wrapper_storage_lives_past_the_ttl_threshold` |

### XLM delivery (`ParallaxCctpXlmReceiver`, not deployed)

| Attack | Defence | Test |
| :--- | :--- | :--- |
| Front-runner claims someone else's Circle mint, names themselves as recipient, or passes a zero floor and sandwiches the swap | Recipient must authorise; floor must be above zero. Fixed 2027-01-02 | `xlm-receiver: test_only_the_recipient_can_claim_a_mint_and_a_floor_is_required` |
| Bare panic hides the failure reason | Typed `ReceiverError` | `test_mint_and_swap_reverts_on_zero_mint` |

## Tooling in CI

| Check | Where |
| :--- | :--- |
| Unit, exact-auth and event tests | `.github/workflows/ci.yml` |
| Randomized tests (proptest) | same run; `prop_test.rs` in router and cctp-entry, `prop` module in agent-vault, book |
| Fuzzing (cargo-fuzz, libFuzzer) | `.github/workflows/deep-checks.yml`, targets in `contracts/soroban/fuzz` |
| Mutation testing (cargo-mutants) | `deep-checks.yml`, weekly and on demand |
| Static analysis: Clippy with warnings as errors (blocking); CoinFabrik Scout 0.3.19 (runs, not yet blocking: its upstream build fails) | `.github/workflows/scout.yml` |
| Wasm build attestation and deployed-hash comparison | `.github/workflows/wasm-attest.yml` |

## Known gaps

- **Fixes above are not live on Mainnet yet.** The live router (`CDAB7R…S3M6`) and purchase contract (`CBI5TA…IZO3`) run the code they were deployed with. Upgrading them is an admin action that has not been taken. On 2027-01-02 the live router held no USDC or XLM balance.
- **Single admin key** on each contract. A multisig admin is planned ([`SECURITY.md`](SECURITY.md)).
- **Custodial settlement.** Circle mints to a server settler wallet that swaps for the user; XLM return passes through a server relayer.
- **Prices for the stock buy** come from the destination DEX at settlement, with the buyer's minimum shares as the on-chain floor. There is no on-chain equity price feed on Stellar yet.
- **No external audit.**
