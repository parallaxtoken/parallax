# Limitations

Said plainly. Nothing here is hidden in the README.

## Current product (Stellar)

- **Delivery passes through a settler wallet.** Circle mints USDC to a Parallax settler on the destination network, which swaps it into the stock for the delivery wallet read from the Stellar transaction ([SECURITY.md](SECURITY.md)).
- **Single admin key** on the Stellar entry contract until the multi-signature admin lands (Stage 2 in [ROADMAP.md](ROADMAP.md)).
- **Parallax Agent is Testnet only.** It has not been audited. The Agent page and the plan keeper are not built yet, so plans run when someone calls `run_plan`.
- **Circle's forwarding fee moves.** Each agent order must pass Circle's current fee; a fee below Circle's price leaves the transfer attested but not delivered until it is minted by hand.
- **Solana and BNB Chain** buys and sells are built but no Mainnet round trip is recorded yet.
- **Not advice.** Tokenized stocks are issuer tokens that track shares, not shares. Read the issuer terms.

## Original BNB Chain standing-order engine

The limits below describe the first version of Parallax (standing orders on BNB Chain with a keeper). They are kept for the record.

1. **The floor is a floor, not the best price.** The book accepts any fill at or above the signed shares. An untrusted filler could deliver exactly the floor. The keeper picks the most shares among allowlisted routes; the contract only guarantees the minimum. Set a tight floor.
2. **Mostly one wrapper family is deep.** On BNB Chain the bStocks pools are orders of magnitude deeper than Ondo and xStocks pools (measured in `DISCOVERY.md`). Standing orders in practice fill from bStocks; Ondo through the aggregator when the order is large enough; xStocks have no usable route.
3. **Ondo minimum order.** The aggregator enforces a 5 USD minimum order on Ondo names. Smaller orders can only use direct pools, which are thin for Ondo.
4. **One xStocks unit assumption.** That one xStocks balance unit equals one share follows issuer documentation; the pools are too thin to confirm it from price.
5. **The aggregator router is not verified source.** The allowlisted aggregator router has no verified source on the explorer. The exact-amount approval and the share floor bound the damage to a refused fill; the decision is recorded in `DECISIONS.md`.
6. **Keeper hosting.** The keeper runs on Render's free plan in Singapore. A free web service sleeps without inbound traffic, so a self-ping and a scheduled GitHub workflow keep it awake. GitHub schedules can be delayed, so a short gap is possible and the keeper catches up on the next pass. The mainnet autonomy evidence itself was produced earlier, on the author machine.
7. **ERC-8183 settlement.** The reference policy has a seven day dispute window, so the certificate job cannot settle before the submission deadline. It is shown as Submitted, not Completed.
8. **Paid certificates.** The x402 endpoint settled a real payment through B402, but the pay-to address fixed at onboarding is the owner test wallet, not the keeper, so the keeper does not earn from it yet. Re-onboarding with the keeper address makes the loop self-funding.
9. **History.** Unit history of bStocks multipliers beyond the scanned window is not reconstructed; the oracle log scan covers the recent window only.
10. **Calendar.** NYSE holidays and half days are encoded for 2026 and 2027 and cross-checked against the API session; they are not a trading calendar service.
11. **Not advice.** Tokenized stocks are certificates or tracker tokens, not shares. Read the issuer terms.
12. **The independent reference is a public endpoint without a service level.** Yahoo Finance chart and Nasdaq quote can rate-limit or time out; both failing makes the keeper wait and the planner decline (fail closed). In the snapshot one of ten tickers could not be confirmed because of a timeout. A live `REFERENCE_DISAGREE` has not occurred, so the refusal is proven by tests.
13. **Top-liquidity reports liquidity in USD for only some pools.** The endpoint returns pools and venues, but `liquidityUsd` is null for many of them (all of the NVDAon pools), so the Depth column shows counts and venues, not dollars.
14. **Portfolio cost basis is per token.** The Address Portfolio API gives an average buy price per token; Parallax divides by the unit read now, so a unit change after the buy moves the displayed cost basis.
15. **Certificates sold is a chain count.** It counts transfers of exactly the certificate price to the pay-to address, so an unrelated transfer of the same amount would be counted.
16. **The Supabase mirror of keeper decisions needs one migration.** The `detail` column is added by `services/keeper/schema.sql`; until it is run in the SQL editor the mirror writes rows without it.
17. **Agent Studio is used for identity and the endpoint, not as the runtime.** The managed trial runtime is testnet-only, so the mainnet seller stays self-hosted.
18. **Stellar & Cross-Chain Operational Boundaries (Full Orbit).**
    - **Relayer & Settler Gas Budgets + Trustless V3 Contracts:** Automatic Base stock delivery currently uses `0xA432…3bF3` (`~0.0056 ETH` on Base L2, racing KyberSwap & LI.FI in parallel for best shares) and automatic zero-popup Stellar `USDC`/`XLM` return uses relayer `GBK7…D2XF` (`~1.42 XLM` spendable above reserve; live readiness is surfaced on `/app/claim` and Sell, with permissionless `/app/claim` fallback). Trustless zero-hot-wallet V3 replacements — EVM `ParallaxCctpHookReceiver.sol` (`5/5` Foundry tests) and Soroban Protocol 30 `parallax-xlm-receiver` (`4/4` Rust tests, `13.1 KB` WASM) — are built and passing CI but not yet audited by a third party, staged for post-hackathon Mainnet activation once Circle CCTP V2 hook payloads & composable Stellar forwarder hooks are enabled end-to-end.
    - **Base Wallet Batching Support:** `wallet_getCapabilities` is probed live on connect so EIP-5792 v2.0.0 wallets (Coinbase Passkey Smart Wallet — now 1-click from Buy — and MetaMask EIP-7702 Smart Accounts) show and run 1-click atomic `[approve + sell]` batching, while plain EOA wallets honestly show 2-step `Approve & Sell` + 0-popup Stellar delivery.
    - **Solana Destination ATA:** Solana auto-settler (`UQQo9…`) is unfunded by design (Option B), so Stellar → Solana bridges native USDC directly into the recipient's existing Solana USDC Associated Token Account (ATA) and provides a client-signed Jupiter xStocks swap action.
    - **Stage 3 Native Stellar Equity SACs:** `ParallaxBook`, `WrapperRegistry`, `ParallaxOracle` v2, `ParallaxDepositRouter`, `ParallaxAgentPolicy` v2, `ParallaxBatchRouter`, and `ParallaxCctpXlmReceiver` run on Stellar Testnet / local Protocol 30 CI today while regulated 1:1 Stellar Mainnet equity SACs roll out.

