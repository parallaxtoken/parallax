# Parallax Roadmap

Parallax lets anyone with a Stellar wallet invest in US stocks, wherever the stock's issuer serves them. It matters most where buying US stocks is hard today, such as much of Africa, Latin America and Asia. It gets there in three steps:

1. **Today:** pay in USDC or XLM on Stellar and receive a tokenized US stock on another network, then sell back to Stellar.
2. **Next:** trade through Stellar. Orders are placed, held and settled by Soroban contracts on Stellar Mainnet, even while the stock itself sits on another network.
3. **End goal:** stocks on Stellar. When regulated stock tokens are issued on Stellar itself, Parallax lists them and trades them there, with no bridge.

This page separates what works today from what comes next. The funded work and its acceptance tests are in [PROPOSAL.md](PROPOSAL.md).

*Last updated: 2027-01-01*

## At a glance

| Stage | Goal | Status |
|---|---|---|
| **1. Buy and sell from Stellar** | Pay USDC or XLM with one Stellar signature, receive the stock on another network, and sell back to Stellar | **Live on Mainnet** |
| **2. Safe and reachable everywhere** | Shared contract control, delivery without a server-held wallet, an audit, more wallets, and a path from local money to USDC on Stellar | **Next** |
| **Parallax Agent** | An AI agent or auto-invest plan buys within rules the owner signed, spending from the owner's own wallet | **Contract and MCP tools run on Stellar Testnet** |
| **3. Trade through Stellar** | Standing orders placed and settled by Soroban contracts on Stellar Mainnet | **Contracts run on Stellar Testnet** |
| **4. Stocks on Stellar** | List and trade regulated stock tokens issued on Stellar | **Waiting for a regulated issuer on Stellar** |

## Who it is for, and why Stellar

- **The money is already on Stellar.** Services such as MoneyGram, Yellow Card and Onafriq move cash, bank money and mobile money into and out of USDC on Stellar in many countries. Parallax turns that USDC into US stocks, and back.
- **Small amounts work.** Stellar's own network fee is a fraction of a cent, and purchases of about \$2 have completed on Mainnet ([EVIDENCE.md](EVIDENCE.md)).
- **One wallet.** The buyer never needs a second network's coin for gas to buy, and sale proceeds come home to the same Stellar wallet.

Parallax does not issue stocks or check who may buy them. Each stock token's issuer sets the countries it serves, and the app must show those terms before a purchase (Stage 2).

## Network status

| Network | Buy | Sell | Mainnet round trip from Stellar |
|---|---|---|---|
| Base | Live | Live | Completed |
| Robinhood Chain | Live | Live | Completed 2027-01-01 |
| Solana | Built | Built | Not yet recorded |
| BNB Chain | Built | Built | Not yet recorded |

Transaction links are in [EVIDENCE.md](EVIDENCE.md).

## Stage 1: Buy and sell from Stellar (Live on Mainnet)

- [x] `ParallaxCctpEntry` on Stellar Mainnet (Soroban), upgraded to v2 on 2026-12-28
- [x] One-signature purchase in USDC, or in XLM through Aquarius
- [x] Sell back to USDC or XLM on Stellar
- [x] `ParallaxRouter` on Stellar Mainnet and the reverse router on Base Mainnet
- [x] ETH for gas included with a Robinhood purchase when the wallet has too little
- [x] Recovery page for purchases that did not finish
- [x] TypeScript SDK on npm (0.1.0)

## Stage 2: Safe and reachable everywhere (next)

### Control and security
- [ ] Move the contract admin from a single key to a multi-signature account
- [ ] Add a public delay before contract upgrades
- [ ] Make static analysis block unsafe changes
- [ ] Add fuzz tests for the live purchase contract on `soroban-sdk` 30
- [ ] Complete a third-party audit and fix its findings

### Delivery
- [ ] Deliver Base purchases through a contract instead of a server-held wallet
- [ ] Let buyers refund a failed purchase without our server
- [ ] Record a Mainnet round trip on Solana and on BNB Chain, or hide that network until one is recorded
- [ ] Make selling one signature in every wallet, not only in wallets that batch calls

### Access
- [ ] Support more Stellar wallets, including LOBSTR and xBull, through Wallets Kit v2
- [ ] Add money to a Stellar wallet from inside the app through a Stellar anchor (SEP-1, SEP-10, SEP-24), tested first on Testnet
- [ ] Show each stock token's issuer terms and country limits before a purchase
- [ ] Accept Protocol 30 `W` addresses (CAP-84) wherever the app reads a Stellar address
- [ ] Translations, starting with Spanish and French
- [ ] A Testnet mode, so anyone can try a purchase without real money

### Usage
- [ ] Publish a usage page built from contract events
- [ ] Reach 100 wallets, 250 purchases and \$50,000 in purchases, not counting team wallets

## Parallax Agent (contract and MCP tools run on Stellar Testnet)

The owner keeps USDC in their own Stellar wallet, gives the `ParallaxAgentVault` contract a USDC spending limit, and signs an agent's rules once. The contract checks every order against those rules; the agent signs with its own key and never holds the owner's money. Design: [`docs/AGENT_UPGRADE.md`](docs/AGENT_UPGRADE.md).

- [x] Agent Vault contract with mandates, approvals for large orders, auto-invest plans and per-order Circle fees
- [x] Deployed to Testnet; agent buy, approved order and plan run delivered on Base Sepolia ([EVIDENCE.md](EVIDENCE.md))
- [x] SDK client (`ParallaxAgentVaultClient`) and MCP tools (`get_mandate`, `list_agent_orders`, `simulate_agent_order`, `build_agent_order`), live on the production MCP server
- [ ] Agent page in the app: set the limit and rules, approve orders, see receipts
- [ ] Keeper job that runs due plans
- [ ] Audit and multi-signature admin (with Stage 2), then a small Mainnet beta with low limits

## Stage 3: Trade through Stellar (contracts run on Stellar Testnet)

`ParallaxBook`, `WrapperRegistry` and `ParallaxOracle` run on Stellar Testnet. They let a user place a standing order in real shares: the USDC waits in a Soroban contract on Stellar until the price is reached, and a stock split or dividend cannot quietly change what they receive.

The Mainnet version fills each order through the Stage 1 purchase path, so trading happens on Stellar even while the stock is delivered on another network.

- [x] Contracts deployed to Testnet ([`.deployments/testnet.json`](.deployments/testnet.json))
- [ ] Connect the live Reflector price feed ([issue 10](https://github.com/parallaxtoken/parallax/issues/10))
- [ ] Add a Soroswap adapter ([issue 9](https://github.com/parallaxtoken/parallax/issues/9))
- [ ] Let users cancel an order from the app ([issue 6](https://github.com/parallaxtoken/parallax/issues/6))
- [ ] Fill a Testnet order end to end through the Testnet CCTP sandbox
- [ ] Audit `ParallaxBook` with the Stage 2 audit, then deploy it to Stellar Mainnet
- [ ] First Mainnet standing order filled and delivered, with its transactions in [EVIDENCE.md](EVIDENCE.md)

Stage 3 starts on Mainnet only after the Stage 2 audit and multi-signature admin are in place.

## Stage 4: Stocks on Stellar (end goal)

DTCC and the Stellar Development Foundation [announced in May 2026](https://www.coindesk.com/business/2026/05/27/dtcc-plans-to-bring-tokenized-assets-to-stellar-in-latest-wall-street-blockchain-push) a plan to bring tokenized stocks, funds and Treasuries to Stellar. When a regulated stock token is live on Stellar, Parallax will:

- [ ] List it as a Stellar asset, through its Stellar Asset Contract
- [ ] Trade it in `ParallaxBook` directly on Stellar, with no bridge
- [ ] Follow its issuer's rules: tokens that need the issuer's approval (`AUTH_REQUIRED`) are offered only after that approval is visible on-chain
- [ ] Keep the Stage 1 path for stocks that are only on other networks

There is no date for Stage 4, because it depends on a regulated issuer bringing stocks to Stellar and allowing Parallax to hold them.

## Known limits

Parallax currently uses a server-held wallet to deliver purchases and a single admin key for its Stellar contract. The Parallax Agent is on Testnet only. [SECURITY.md](SECURITY.md) and [LIMITATIONS.md](LIMITATIONS.md) describe both.
