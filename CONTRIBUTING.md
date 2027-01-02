# Contributing to Parallax

Thank you for contributing to **Parallax**. Parallax lets a Stellar wallet buy and sell US stocks on other networks through Circle CCTP V2, and lets an AI agent buy within rules the owner signed. Start with [`README.md`](README.md) and [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Complexity tiers (Stellar Drips Wave)

- `trivial-100` (**100 pts**): docs fixes, test coverage, UI polish, schema validation.
- `medium-150` (**150 pts**): SDK helpers (`packages/stellar-sdk`), MCP tools, wallet UX, keeper and RPC adapters.
- `high-200` (**200 pts**): Soroban contract features (`soroban-sdk` 30, `wasm32v1-none`), new delivery networks, fuzz and property tests, security hardening.

## Rules

1. **One issue per PR.** Write `Closes #<issue>` in the PR description.
2. **No made-up data.** Never return hardcoded prices, fake hashes or fake results. Fail closed when a feed or RPC is down. Numbers in the README must come from files checked by `scripts/check_claims.ts`.
3. **Never hold user funds or keys.** New features keep users' USDC in their own wallet (allowances spent in the same transaction, as the Agent Vault does) and return unsigned transactions for the user or agent to sign.
4. **Soroban baseline:**
   - `soroban-sdk = "30.0.0"`, target `wasm32v1-none`, built with `stellar` CLI 30; each Wasm `<= 128 KB` (CI checks).
   - `__constructor`, `#[contractevent]`, `#[contracterror]` with `#[repr(u32)]`.
   - `extend_ttl` on every storage write; never use TTL as a deadline.
   - Tests assert `env.auths()` for every signed call; `cargo clippy -- -D warnings` and `cargo fmt` clean; `cargo scout-audit` clean.
5. **Client baseline:** Node.js 22+, `@stellar/stellar-sdk` 17+ (never alongside `@stellar/stellar-base`), Freighter or Stellar Wallets Kit v2, `rpc.pollTransaction` for confirmations.

## Check your change

```bash
# Contracts
cd contracts/soroban
cargo test --workspace
cargo clippy -p <crate> -- -D warnings
cargo fmt -p <crate> --check
stellar contract build --package <crate>     # stellar CLI 30

# TypeScript (from the repo root)
pnpm install
pnpm --filter @parallaxtoken/stellar-sdk test
(cd apps/web && npx tsc --noEmit)
pnpm test:hygiene
pnpm test:e2e
npx tsx scripts/check_claims.ts
```

`pnpm test:hygiene` and `pnpm test:e2e` rewrite the summaries in `data/tests/`; commit them only when your change adds or removes tests.

## Security

Report vulnerabilities privately as described in [`SECURITY.md`](SECURITY.md), not in a public issue.
