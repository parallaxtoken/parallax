---
name: parallax
description: |
  Use when the user wants to buy or sell a US stock (NVDA, AAPL, TSLA, MSFT, GOOGL, AMZN, META, SPY, QQQ) from a
  Stellar wallet with USDC or XLM, delivered to Base, Solana, Robinhood Chain or BNB Chain; to compare prices or check
  a price; to track a cross-chain transfer; or to let an AI agent buy within rules the owner signed (Parallax Agent).
  Parallax quotes and builds; the user's wallet, or the agent's own key, signs. This skill never signs or holds keys.
metadata:
  author: Parallax
  version: '0.2.0'
---

# Parallax

Base URL: `${PARALLAX_ORIGIN}` (default `https://web-mu-rosy-80.vercel.app`). Every endpoint below is public and
needs no key. Nothing on the server holds a user's key. The same tools are available over MCP at `POST /mcp`.

## Buy a stock from Stellar

1. **Quote:** `GET /api/cctp/quote?ticker=NVDA&amount=5&payAsset=USDC` (or `payAsset=XLM`).
   Show the user the network, expected shares, fees and the total before anything is signed.
2. **Execute:** send the user to `/app/t/{TICKER}`. They sign once on Stellar; Circle CCTP V2 moves the USDC and
   the stock arrives in the wallet they chose. Stock delivery passes through a Parallax settler wallet (SECURITY.md).
3. **Track:** `GET /api/cctp/status?txHash=<64-hex Stellar hash>` until the destination mint is confirmed.

## Sell a stock back to Stellar

- `GET /api/cctp/sell?venue=base|robinhood|bsc|solana&ticker=NVDA&shares=0.05` quotes the USDC and XLM the user gets
  on Stellar. `POST /api/cctp/sell` builds the sale for the user's wallet on that network to sign.

## Check a price

- `GET /api/oracle/guard?ticker=NVDA` returns the median of three sources and `PASS` or `BLOCK` (250 bps limit).
  Say which it is before suggesting a trade.

## Parallax Agent (Stellar Testnet)

The owner keeps USDC in their own Stellar wallet (`G…`), gives the Agent Vault a USDC spending limit, and signs the
agent's rules once: largest order, daily cap, allowed stocks with the highest price per share, approval threshold,
fee ceilings and the delivery wallet. The agent then orders with its own key, and the contract refuses anything
outside the rules.

Use the MCP tools (`POST /mcp`, JSON-RPC `tools/call`):

| Tool | Use it to |
|---|---|
| `get_mandate` | Read the owner's rules for this agent and what it may still spend |
| `list_agent_orders` | See orders waiting for the owner and the owner's auto-invest plans |
| `simulate_agent_order` | Check an order first: `executes_now`, `waits_for_owner_approval`, or `refused` with the reason |
| `build_agent_order` | Get the unsigned transaction, with Circle's current forwarding fee filled in |

Always simulate before building. If the result is `refused`, tell the user the reason in plain words
(`AllowanceTooLow`: the owner's spending limit is too low; `TickerNotAllowed`: that stock is not in the rules;
`OrderCapExceeded` / `DailyCapExceeded`: too large for today's rules). Never try to work around a refusal.

## Rules

- Never ask for, store or handle a private key, seed phrase or password. The user's wallet or the agent's own key signs.
- Show amounts, fees and the delivery wallet before the user signs.
- Do not give personal investment advice; quote and explain, and let the user decide.
