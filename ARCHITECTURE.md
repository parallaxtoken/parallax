# Parallax Architecture

Parallax lets a Stellar wallet buy and sell US stocks that live on other networks (Base, Solana, Robinhood Chain, BNB Chain), paying with USDC or XLM and signing once on Stellar. USDC moves between networks through Circle CCTP V2.

This file describes what runs today. Contract addresses and proof are in [`.deployments/`](.deployments) and [`EVIDENCE.md`](EVIDENCE.md); known gaps are in [`LIMITATIONS.md`](LIMITATIONS.md) and [`SECURITY.md`](SECURITY.md).

---

## 1. The whole system

```mermaid
flowchart LR
  subgraph Stellar["Stellar (Soroban, Protocol 30)"]
    W["Owner wallet G…<br/>Freighter"]
    A["AI agent key G…<br/>or plan keeper"]
    V["ParallaxAgentVault<br/>(Testnet)"]
    E["ParallaxCctpEntry v2<br/>(Mainnet)"]
    AQ["Aquarius XLM/USDC pool"]
    M["Circle TokenMessengerMinter"]
  end
  subgraph Off["Parallax services"]
    MCP["MCP server /mcp<br/>(read-only, no keys)"]
    S["Settler<br/>/api/cctp/settle"]
  end
  subgraph Dest["Destination networks"]
    B["Base: ParallaxCctpReceiver<br/>+ KyberSwap"]
    SO["Solana: Jupiter"]
    RH["Robinhood Chain / BNB Chain<br/>(LI.FI)"]
  end

  W -->|"buy, one signature"| E
  W -->|"rules + USDC limit"| V
  A -->|"order within rules"| V
  A -. "rules, dry runs,<br/>unsigned orders" .- MCP
  V -->|"same live buy function"| E
  E -->|"XLM → USDC (optional)"| AQ
  E -->|"burn USDC + delivery wallet"| M
  M -->|"Circle attests and mints"| B
  M --> SO
  B --> S
  S -->|"swap USDC into the stock"| RH
  S -->|"stock to the owner's wallet"| Dest
```

1. **Quote.** Live prices from Aquarius (Stellar), KyberSwap (Base), Jupiter (Solana), LI.FI (BNB Chain, Robinhood Chain) and Circle's forwarding fee.
2. **Buy, one signature.** `ParallaxCctpEntry::buy_stock_cross_chain_v2` takes the fee, burns USDC through Circle CCTP V2 and stores the delivery wallet on-chain. `buy_stock_cross_chain_with_xlm` swaps XLM on Aquarius first, in the same transaction.
3. **Delivery.** When Circle mints USDC on the destination network, the settler reads the delivery wallet from the Stellar transaction and swaps the USDC into the stock for that wallet.
4. **Sell.** The stock is sold on its network and the proceeds return to Stellar as USDC or XLM, through Circle (`CctpForwarder`, no Stellar signature) or NEAR Intents.
5. **Agent.** An AI agent or an auto-invest plan buys through the Agent Vault, inside rules the owner signed, with the USDC pulled from the owner's own wallet per order (section 3).

---

## 2. Contracts

### Stellar (Soroban) — `contracts/soroban/`

Rust, `soroban-sdk = "30.0.0"`, target `wasm32v1-none`, built with `stellar` CLI 30. Release profile: `opt-level = "z"`, `overflow-checks = true`, `lto = true`, `panic = "abort"`; CI fails any Wasm over 128 KB.

| Crate | Network | What it does |
|---|---|---|
| `cctp-entry` | **Mainnet** | `ParallaxCctpEntry` v2: buy with USDC or XLM in one signature, fee and route checks per destination domain, Circle CCTP V2 burn (with or without Circle's forwarding hook), delivery wallet stored on-chain |
| `agent-vault` | Testnet | `ParallaxAgentVault`: the Parallax Agent (section 3) |
| `xlm-receiver` | Mainnet | Receives sale proceeds and pays XLM to the seller's Stellar wallet |
| `agent-policy`, `batch-router`, `deposit-router`, `router`, `oracle` | Testnet | Orbit tools: multi-account payouts with caps, batch sends, muxed deposit routes, stock ↔ XLM router, three-source median price guard |
| `book`, `registry` | Testnet | `ParallaxBook` and `WrapperRegistry`: owning stock tokens directly on Stellar (limit orders in real shares, wrapper catalog with SEP-40 prices); waits for regulated stock tokens on Stellar (see below) |
| `mock-cctp`, `mock-aquarius-pool` | Tests | Exact-ABI twins of Circle's messenger and the Aquarius pool for offline tests |
| `types` | Library | Shared types, errors, fixed-point helpers, TTL constants |

**Stock tokens on Stellar (`ParallaxBook`, `WrapperRegistry`).** Orders are priced in real shares (18-decimal WAD) and the share delivered is checked in the fill transaction using the registry's SEP-40 price and share multiplier. `ParallaxBook` holds no user funds between transactions: it pulls each side through token allowances and measures balances before and after each transfer. Permissionless Stellar Asset Contracts settle directly; regulated ones with `AUTH_REQUIRED` or clawback (for example Franklin Templeton `BENJI`) need the issuer to authorize the contract before listing on Mainnet.

### Other networks

| Path | Network | What it does |
|---|---|---|
| `contracts/src/ParallaxCctpReceiver.sol` | Base Mainnet | Receives Circle-minted USDC for buys |
| `contracts/src/ParallaxBaseReverseRouter.sol` | Base Mainnet | One-transaction sell: pinned KyberSwap router, exact-amount approval, Circle burn back to Stellar |
| `contracts/solana/` | Solana | Anchor program for Solana delivery |

---

## 3. Parallax Agent (`ParallaxAgentVault`)

<p align="center"><img src="docs/media/parallax-agent-flow.svg" width="100%" alt="How Parallax Agent works" /></p>

**Where the money is.** The owner's USDC stays in the owner's own Stellar wallet (`G…`). The owner sets a USDC spending limit for the vault on the USDC token itself (`approve`). Each order pulls exactly its amount (`transfer_from`), spends it through the entry contract in the same transaction, and returns any rounding remainder; the contract checks it ends every order holding exactly what it held before (zero). The owner can lower the limit to zero at any time without calling the vault.

**Who can do what.**

| Caller | Can | Cannot |
|---|---|---|
| Owner (signs) | Set the USDC limit; grant, change or revoke an agent's mandate; approve or reject waiting orders; create, pause or cancel plans | — |
| Agent (its own key) | `execute_agent_buy` within its mandate | Change the rules, the stock, the delivery wallet or the price limit; spend above the limit |
| Anyone (keeper) | `run_plan` when a plan is due, passing only Circle's current fee | Change anything else in the plan; run it early or twice |
| Admin | Set launch limits, pause new orders, hand over admin | Move any owner's USDC |

**Checks on every order:** mandate active and not expired; stock allowed and price per share under the owner's highest price (sets the minimum shares); order size, daily cap and orders per day; approval threshold (larger orders wait up to a day for the owner); total fee and Circle forwarding fee under the owner's ceilings; launch limits; owner's USDC limit and wallet balance; destination route accepted by the entry contract.

**Forwarding fee.** Circle charges the whole forwarding fee an order gives it, and the price moves. So the mandate stores a ceiling (`max_forward_fee`) and each call passes Circle's current fee, read from `GET /v2/burn/USDC/fees/27/{domain}?forward=true`. A fee below Circle's price only delays delivery; it cannot redirect the USDC.

**Authorization.** The vault authorizes, in its own name, exactly three inner steps of each order: the fee transfer to the entry, the burn allowance for Circle's messenger, and the burn itself, with that order's amounts (`authorize_as_current_contract`).

**Errors** (`VaultError`): 1 Paused, 2 InvalidParams, 3 InsufficientBalance, 4 MandateNotFound, 5 MandateInactive, 6 TickerNotAllowed, 7 OrderCapExceeded, 8 DailyCapExceeded, 9 OrderCountExceeded, 10 LaunchOrderLimit, 11 LaunchDailyLimit, 12 PendingNotFound, 13 PendingExpired, 14 TooManyPending, 15 PlanNotFound, 16 PlanNotDue, 17 PlanEnded, 18 PlanPaused, 19 TooManyPlans, 20 DomainNotAllowed, 21 FeeAboveLimit, 22 EntryRejected, 23 MathOverflow, 24 InvariantViolated, 25 AllowanceTooLow.

**How an agent uses it.**

```mermaid
sequenceDiagram
  participant O as Owner (G…)
  participant U as USDC token
  participant Ag as AI agent
  participant MCP as Parallax MCP
  participant V as ParallaxAgentVault
  participant E as ParallaxCctpEntry
  participant C as Circle CCTP V2
  O->>U: approve(vault, limit)
  O->>V: grant_mandate(agent, rules)
  Ag->>MCP: simulate_agent_order / build_agent_order
  MCP-->>Ag: verdict + unsigned transaction (Circle fee filled in)
  Ag->>V: execute_agent_buy (signed by the agent)
  V->>U: transfer_from(owner → vault, amount)
  V->>E: buy_stock_cross_chain_v2
  E->>C: burn USDC, delivery wallet on-chain
  C-->>O: stock delivered to the owner's wallet on the destination network
```

---

## 4. Storage and TTL (Soroban)

| Contract | Instance storage | Persistent storage |
|---|---|---|
| `ParallaxCctpEntry` | admin, USDC, messenger, fees, limits | per-domain route config |
| `ParallaxAgentVault` | config (admin, USDC, entry, messenger), launch limits, pause, order and plan counters | per owner: daily spend, mandates (per agent), waiting orders, plan ids, plans |

TTL is extended on every write. TTL expiry is never used as a deadline: expiry, plan timing and waiting-order lifetimes use the ledger timestamp.

---

## 5. Off-chain

| Path | Role |
|---|---|
| `apps/web` | Next.js app: Shelf, buy and sell pages, swap, claim, Orbit, the public API (`/api/*`), the MCP server (`/mcp`), `llms.txt`, agent card and OpenAPI |
| `apps/web/app/api/cctp/settle` | Settler: reads the delivery wallet from Stellar and swaps minted USDC into the stock |
| `packages/stellar-sdk` | `@parallaxtoken/stellar-sdk`: `ParallaxCctpClient`, `ParallaxAgentVaultClient`, router, book and registry clients, SEP-10 and SEP-38 helpers |
| `packages/registry` | Network configs, asset catalog and contract addresses |
| `packages/kernel` | Fixed-point math (WAD, stroops, basis points) |
| `packages/verify`, `packages/independent`, `packages/binance` | Independent checks and reference prices |
| `services/keeper`, `services/agent` | Background jobs (order-book keeper; agent scheduler) |

### MCP server (`POST /mcp`)

Stateless JSON-RPC 2.0, no auth, no keys. It never signs or submits.

| Tool | What it does |
|---|---|
| `list_markets` | Stocks, networks and contract ids |
| `quote_stock_buy`, `quote_stock_sell` | Live buy and sell quotes |
| `check_oracle_guard` | Three-source median price check |
| `track_transfer` | Follows a Stellar burn through Circle to the destination mint |
| `plan_agent_batch` | Multi-account payout planning (`ParallaxAgentPolicy`) |
| `get_mandate`, `list_agent_orders` | An owner's agent rules, what is left to spend, waiting orders and plans (Testnet) |
| `simulate_agent_order` | Would this agent order execute, wait, or be refused, and why (Testnet) |
| `build_agent_order` | Unsigned agent order with Circle's current fee, for the agent to sign (Testnet) |

---

## 6. Trust and custody, plainly

- The Stellar entry contract has a single admin key; stock delivery passes through a Parallax settler wallet. Both are planned to change ([`SECURITY.md`](SECURITY.md)).
- The Agent Vault never holds owners' USDC between transactions, and its admin cannot move owners' funds. It is on Testnet only; Mainnet waits for review ([`docs/AGENT_UPGRADE.md`](docs/AGENT_UPGRADE.md)).
