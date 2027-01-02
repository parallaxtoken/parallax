# Parallax Agent: upgrade plan (draft)

*Draft, 2027-01-02. Status: Phase 1 done, and the MCP tools from Phase 2 are built. The Agent Vault (`contracts/soroban/crates/agent-vault`) passes 18/18 unit tests and is deployed on Stellar Testnet at `CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK`. The owner's USDC stays in the owner's own wallet under a spending limit; an agent buy, an approved large order and a plan run were delivered on Base Sepolia at Circle's live forwarding fee (see `EVIDENCE.md`). The SDK has `ParallaxAgentVaultClient`; the MCP server has `get_mandate`, `list_agent_orders`, `simulate_agent_order` and `build_agent_order`. The Agent page (`/app/agent`), receipts and the plan keeper are built (2027-01-02): the page reads the owner's limit, rules, pending orders, plans and orders from the vault and its events, and the owner signs every change in Freighter; `GET /api/agent/vault` and `POST /api/agent/vault` build unsigned transactions only; `scripts/agent/run_plans.ts` runs due plans (dry run without `AGENT_KEEPER_SECRET`), and `/api/agent/vault/keeper` shows what is due. The keeper runs hourly as a private Vercel scheduled function (`agent-plan-keeper` → `/api/agent/vault/keeper/run`), paying fees from its own Testnet account `GBX64NVX6NDDWMCTLECEYQ4XGZVAEZ4CYTNG7USFC7ROLM2Y6I22THUQ` (secret `AGENT_KEEPER_SECRET`, production only).*

## What it is

Parallax Agent lets a person give an AI agent, or a schedule, permission to buy US stocks for them. The rules are set by the owner and enforced by a Soroban contract on Stellar: how much, how often, which stocks, and where the stocks are delivered. The agent can act only inside those rules, and the owner can stop it at any moment.

**Buying and swapping stay exactly as they are.** The live contracts (`ParallaxCctpEntry`, `ParallaxRouter` and the Base reverse router) are not changed. The agent layer calls the live purchase function like any other buyer.

## Why these features

An analysis of 178 projects approved for Stellar Wave (agent, recurring-payment and trading projects) found:

- The most common features are an activity page (about 70%), receipts (54%), simulation before signing (47 to 64%), and caps, allowlists, expiry and an off switch (25 to 36%).
- Rare features that fit Parallax: stock auto-invest (0 to 6%) and owner approval above an amount (4 to 12%).

Version 1 takes the common safety features and the two rare ones. Everything else waits (see "Later").

## Version 1

### 1. Agent Vault (new contract `ParallaxAgentVault`)

`ParallaxAgentVault` is a new contract. The existing Testnet `ParallaxAgentPolicy` stays as it is, because the Orbit batch payouts (`/app/orbit`, `/api/agent/batch`) use it.

The owner's USDC stays in the owner's own Stellar wallet. The owner sets a USDC spending limit for the vault on the USDC token (`approve`), and each order pulls exactly its amount and spends it in the same transaction, so the vault holds no USDC between transactions. The owner can lower the limit to zero at any time without calling the vault. (The first Testnet versions used deposits; this changed on 2027-01-02 so owners' money never sits in a contract.) Each mandate, one per agent, sets:

| Rule | In `ParallaxAgentPolicy` today |
|---|---|
| Largest single order | Yes |
| Daily spending cap | Yes |
| Allowed stocks | Yes |
| Locked delivery wallet and network | Yes |
| Expiry date | Yes |
| Instant revoke | Yes |
| **Highest price per share** the owner will pay, per stock | New |
| **Approval above an amount**: larger orders wait for the owner | New |
| **Most orders per day** | New |
| **Highest total fee per order** | New |

All ten rules are in `ParallaxAgentVault`. Granting the mandate again on the same day keeps that day's spending and order count, so it cannot reset the caps.

### 2. Direct purchase through the live contract

Today the Testnet vault sends USDC to a settlement address, and the purchase happens off-chain. In version 1 the vault calls `ParallaxCctpEntry.buy_stock_cross_chain_v2` itself, as the buyer. The delivery wallet comes from the mandate, so neither the agent nor Parallax can redirect the stock.

Because the purchase contract, not the vault, moves the USDC out of the vault, the vault authorises exactly three inner steps with `env.authorize_as_current_contract`, for the amounts of that order only:
- the protocol fee transfer;
- the burn allowance to Circle's messenger;
- the burn itself.

The tests run an agent order with only the agent's signature, and a plan purchase with no signature at all. They check that afterwards the vault holds exactly the owners' balances and that no allowance is left.

The vault sets `min_shares_wad` to at least the amount burned divided by the owner's highest price per share, or higher if the agent asks for more. An agent or keeper cannot accept a worse price than the owner allowed.

### 3. Auto-invest plans

The owner creates a plan: which stock, how much, how often (weekly or monthly), and an end date. When a purchase is due, anyone can call `run_plan`; Parallax's keeper does it in practice. The contract checks the timing, the owner's balance and the launch limits, then buys through the live contract. Plans need at least a day between purchases. Missed purchases do not pile up: a late run buys once, and the next purchase is one interval later.

The caller chooses nothing: the stock, amount, delivery wallet and price limit all come from the plan.

### 4. Approval above an amount

An agent order above the owner's threshold is stored as pending instead of executed. The owner approves or rejects it on the Agent page. Pending orders expire after 24 hours, and the USDC stays in the owner's balance until approval.

### 5. MCP tools that build but never sign

| Tool | What it returns |
|---|---|
| `get_mandate` | The agent's rules, what it has spent today, and its remaining balance |
| `simulate_agent_order` | Expected shares and fees, and which rule would block the order, before anything is signed |
| `build_agent_order` | An unsigned transaction for `execute_agent_buy`, for the agent to sign with its own key |
| `list_agent_orders` | The agent's past orders, with receipts |

The six existing read-only tools stay as they are.

### 6. Agent page and receipts

`/app/agent` shows the owner:

- the USDC the agent may still spend, with a control to change the spending limit;
- each agent's rules, and spending against each cap;
- pending approvals, with Approve and Reject;
- auto-invest plans, with Pause and Cancel;
- every order, linking to its receipt, and a Revoke button per agent.

Each receipt shows the Stellar transaction, the cross-chain transfer status (`track_transfer`) and the delivery transaction.

## How it works

**The owner:**
1. Connects a Stellar wallet and opens the Agent page.
2. Sets a USDC spending limit for the vault on their own wallet.
3. Either adds an agent (its Stellar address, plus the rules) or creates an auto-invest plan.
4. Watches orders arrive, approves large ones, and revokes or lowers the limit at any time.

**An agent:**
1. Reads its rules with `get_mandate`.
2. Checks an order with `simulate_agent_order`.
3. Builds it with `build_agent_order`.
4. Signs with its own key and submits.

## Contract sketch

```rust
// Owner: USDC limit on the USDC token itself, not on the vault
usdc.approve(owner, vault, limit, live_until_ledger)

// Owner (owner.require_auth())
fn grant_mandate(owner, agent, rules: Mandate) -> Mandate
fn revoke_mandate(owner, agent)
fn approve_pending(owner, order_id, forward_fee) -> OrderReceipt
fn reject_pending(owner, order_id)
fn create_plan(owner, plan: Plan) -> u64
fn pause_plan(owner, plan_id, paused: bool)
fn cancel_plan(owner, plan_id)

// Agent (agent.require_auth())
fn execute_agent_buy(owner, agent, ticker, amount_usdc, min_shares_wad, forward_fee) -> OrderOutcome // Executed or Pending

// Anyone, fully bounded by the plan
fn run_plan(owner, plan_id, forward_fee) -> OrderReceipt

// Read
fn get_mandate(owner, agent) -> Option<Mandate>
fn get_plan(owner, plan_id) -> Option<Plan>
fn spendable(owner) -> i128 // min(owner's limit for the vault, wallet balance)
fn pending(owner) -> Vec<PendingOrder>
```

Every change publishes an event, so the Agent page and receipts can be rebuilt from the chain alone.

## Safety rules

- The vault never spends more than the owner's own balance, and one owner's balance can never pay for another owner's order.
- Storage is updated before the call to the purchase contract.
- `run_plan` cannot change the stock, the amount, the delivery wallet or the price limit. Its caller passes only Circle's forwarding fee, which cannot exceed the plan's ceiling.
- Tests check the exact signatures each function requires, every cap and limit, expiry, revoke and pending expiry, and that the vault holds nothing beyond owners' balances.
- The agent never recommends what to buy. The owner sets every rule, and the agent only carries them out.

## Testnet to Mainnet

| Phase | What happens | Done when |
|---|---|---|
| **1. Contract on Testnet** | Upgrade `ParallaxAgentPolicy` into the vault; add the new rules, plans and pending approvals; call the Testnet `ParallaxCctpEntry` sandbox instead of the settlement address | All contract tests pass; deployed to Testnet |
| **2. Tools and page on Testnet** | The 4 MCP tools, the Agent page and receipts, and a keeper job for `run_plan` | An agent order, an approved large order and a weekly plan each complete on Testnet, with links recorded |
| **3. Public Testnet trial** | Open the Testnet Agent page to anyone, with Testnet mode | Outside testers complete orders; their reports are fixed |
| **4. Mainnet** | Deploy after the audit and the multi-signature admin (Stage 2 of the roadmap), with low starting limits | First Mainnet agent order and first plan purchase recorded in `EVIDENCE.md` |
| **5. Raise limits** | Raise the launch limits step by step | No incidents in the previous period |

Proposed launch limits on Mainnet: 100 USDC per order and 500 USDC per owner per day, enforced by the contract, whatever the owner sets.

## Later (not in version 1)

| Feature | Why it waits |
|---|---|
| Sell mandate (the agent sells, proceeds go only to the owner's Stellar wallet) | Needs a contract on each destination network |
| Limit buy, stop-loss, take-profit | Comes with `ParallaxBook` on Mainnet (roadmap Stage 3) |
| Rebalancing to a target mix | Needs selling first |
| Alerts by email, Telegram or webhook | The Agent page and events come first |
| Plugins for agent frameworks (Vercel AI SDK, LangChain, OpenAI Agents) | Easy once the MCP tools are stable |
| Scoped smart-wallet keys for agents | Needs a smart-account design review |
| Yield on cash waiting for a plan | Adds risk to owners' balances |

## Not planned

- **x402 and MPP payments.** Agents pay for stocks only through the Agent Vault, whose rules are enforced on-chain. Neither protocol is used for purchases, paid API calls or reports.
- **An agent marketplace.** Parallax does not list or sell agents.

## Known limits carried over

- **Forwarding fee (fixed 2027-01-02).** Circle charges the whole forwarding fee it is given, and the price changes, so a fee stored in a mandate either goes stale (Testnet orders at 0.05 USDC were attested but not forwarded when the price rose to 0.0524) or overpays. The route now stores `max_forward_fee`, the owner's ceiling, and each `execute_agent_buy`, `approve_pending` and `run_plan` call passes Circle's current fee, read from `GET /v2/burn/USDC/fees/27/{domain}?forward=true`. `simulate_agent_order` and `build_agent_order` must fill it in. A plan runner who passes too low a fee only delays delivery: the attested USDC can still be minted to the same recipient with `receiveMessage`.
- Delivery on the destination network still uses Parallax's settler wallet until the Stage 2 hook receiver replaces it.
- Fixed 2027-01-02: `/api/agent-card`, `/mcp` and `/api/openapi.json` no longer say "Non-custodial"; they say delivery passes through a Parallax settler wallet, matching `SECURITY.md`. (The 9-market count is correct.)
- Decided 2027-01-02: `/app/agent` is the Agent Vault page; the legacy BNB Chain `ParallaxBook` keeper page moved to `/app/keeper`, and `/app/orbit` keeps the Testnet `ParallaxAgentPolicy` batch payouts. The Nav and Footer "Agent" links point to `/app/agent`.
- The vault keeps no list of an owner's agents or orders, so the page rebuilds them from contract events. Stellar RPC keeps events for about 7 days: older orders drop off the page (rules, plans and pending orders are read from the contract and never drop off), and the owner's browser remembers agents it has seen. A persistent index is a later step.
- Receipts use `parallax.receipt.v1` (`apps/web/lib/server/custody/receipt.ts`) with a SHA-256 fingerprint. On Testnet the delivery is the USDC mint on Base Sepolia reported by Circle's sandbox Iris API; `deliveredShares` stays empty.
