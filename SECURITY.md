# Security

## Security Model

| Actor | Trust | Can do |
|---|---|---|
| Owner | their own funds only | place, cancel; approve exact amounts |
| Keeper / any filler | none | call `fill`; at worst do nothing |
| Registry owner | curation | add wrappers, allowlist routers, deactivate wrappers; cannot touch funds |
| Issuer | external | pause tokens, change units; the book reads both at fill |
| Router | external, allowlisted | receives an exact approval during one call |

### Parallax Agent (`ParallaxAgentVault`, Stellar Testnet)

| Actor | Trust | Can do |
|---|---|---|
| Owner | their own funds only | set a USDC spending limit on their own wallet (`approve`), grant or revoke an agent's rules, approve or reject large orders, create or cancel plans |
| Agent | none beyond its rules | `execute_agent_buy` within the owner's rules and limit; cannot change the rules, stock, price limit or delivery wallet |
| Keeper / anyone | none | `run_plan` when due, passing only Circle's current fee (capped by the owner) |
| Vault admin | launch limits | set launch limits and pause new orders; cannot move owners' USDC |

The vault holds no USDC between transactions: each order pulls exactly its amount from the owner's wallet, spends it, returns the rounding remainder, and checks its own balance is unchanged. The MCP tools only read and build unsigned transactions.

## Properties

See `INVARIANTS.md`. The contract has no admin withdrawal, no custody between transactions, and no unit argument in `fill`.

## Secrets

- Private keys live in `.env.local` locally and in the host secret store only. They are never committed (`.gitignore`) and never sent to the web deployment.
- The web deployment holds the public data API key and public RPC settings only. It has no signing key.
- The keeper key is a dedicated hot wallet funded with transaction fee gas only.

## Reporting

Open a private security advisory on the GitHub repository.

## Custody and operations

Automatic stock delivery is **not** fully non-custodial: Circle mints USDC to a server-held settler wallet, which then swaps it for the user. The Stellar entry contract also has a single admin key that can pause or upgrade it. Direct XLM return likewise passes through a server relayer.

- Automatic XLM relay requires the Convex deployment (`relayClaims` table). Without it, delivery is refused.
