# Parallax Roadmap

Parallax lets people buy and sell tokenized US stocks from a Stellar wallet. This page separates what works today from what comes next. The funded work and its acceptance tests are in [PROPOSAL.md](PROPOSAL.md).

*Last updated: 2027-01-01*

## At a glance

| Stage | Goal | Status |
|---|---|---|
| **1. Buy and sell from Stellar** | Pay USDC or XLM with one Stellar signature, receive the stock on another network, and sell back to Stellar | **Live on Mainnet** |
| **2. Safe for public use** | Shared contract control, delivery without a server-held wallet, an audit, and real users | **Next** |
| **3. Stocks held on Stellar** | Hold stock tokens in a Stellar wallet and place standing orders in real shares | **Testnet; needs a regulated issuer** |

## Network status

| Network | Buy | Sell | Mainnet round trip from Stellar |
|---|---|---|---|
| Base | Live | Live | Completed |
| Robinhood Chain | Live | Live | Completed 2027-01-01 |
| Solana | Built | Built | Not yet recorded |
| BNB Chain | Built | Built | Not yet recorded |

Transaction links are in [EVIDENCE.md](EVIDENCE.md).

## Stage 1: Buy and sell from Stellar (live)

- [x] `ParallaxCctpEntry` on Stellar Mainnet (Soroban), upgraded to v2 on 2026-12-28
- [x] One-signature purchase in USDC, or in XLM through Aquarius
- [x] Sell back to USDC or XLM on Stellar
- [x] `ParallaxRouter` on Stellar Mainnet and the reverse router on Base Mainnet
- [x] ETH for gas included with a Robinhood purchase when the wallet has too little
- [x] Recovery page for purchases that did not finish
- [x] TypeScript SDK on npm (0.1.0)

## Stage 2: Safe for public use (next)

### Control and security
- [ ] Move the contract admin from a single key to a multi-signature account
- [ ] Add a public delay before contract upgrades
- [ ] Make static analysis block unsafe changes ([issue 12](https://github.com/parallaxtoken/parallax/issues/12))
- [ ] Add fuzz tests for the live purchase contract
- [ ] Complete a third-party audit and fix its findings

### Delivery
- [ ] Deliver Base purchases through a contract instead of a server-held wallet
- [ ] Let buyers refund a failed purchase without our server
- [ ] Record a Mainnet round trip on Solana and on BNB Chain

### Access
- [ ] Support more Stellar wallets through Wallets Kit v2 ([issue 5](https://github.com/parallaxtoken/parallax/issues/5))
- [ ] Publish the v2 SDK on npm
- [ ] Move to a custom domain

### Usage
- [ ] Publish a usage page built from contract events
- [ ] Reach 100 wallets, 250 purchases and \$50,000 in purchases, not counting team wallets

## Stage 3: Stocks held on Stellar (Testnet)

`ParallaxBook`, `WrapperRegistry` and `ParallaxOracle` run on Stellar Testnet. They let a user place a standing order in real shares, so a stock split or dividend cannot quietly change what they receive.

- [x] Contracts deployed to Testnet ([`.deployments/testnet.json`](.deployments/testnet.json))
- [ ] Connect the live Reflector price feed ([issue 10](https://github.com/parallaxtoken/parallax/issues/10))
- [ ] Add a Soroswap adapter ([issue 9](https://github.com/parallaxtoken/parallax/issues/9))
- [ ] Partner with a regulated issuer of stock tokens on Stellar
- [ ] Audit and deploy to Mainnet

There is no date for Stage 3, because it depends on a regulated issuer bringing stocks to Stellar.

## Known limits

Parallax currently uses a server-held wallet to deliver purchases and a single admin key for its Stellar contract. [SECURITY.md](SECURITY.md) and [LIMITATIONS.md](LIMITATIONS.md) describe both.
