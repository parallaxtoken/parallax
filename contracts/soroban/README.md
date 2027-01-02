# Parallax Stellar Smart Contracts (Protocol 30 / `soroban-sdk 30.0.0`)

This Cargo workspace contains Parallax's Stellar Smart Contracts, compiled for **`wasm32v1-none`** under the 128 KB (`131,072` B) Wasm size gate.

## Crates

- **`crates/cctp-entry`** (`ParallaxCctpEntry` v2 — **Live on Stellar Mainnet** `CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3`): 1-signature USDC and atomic Aquarius `XLM -> USDC -> Circle CCTP V2` cross-chain stock entry with on-chain `delivery_recipient`.
- **`crates/router`** (`ParallaxRouter` — **Live on Stellar Mainnet** `CDAB7RYZNXUPLWCHVRJW6SC3EGH4NR6PSU2IZSEOUEEIFKQ5CYDUS3M6`): Stock / USDC / XLM swap router.
- **`crates/agent-vault`** (`ParallaxAgentVault` — **Live on Stellar Testnet** `CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK`): Allowance-based non-custodial agent mandate, approval-threshold, and auto-invest plan contract that calls `ParallaxCctpEntry::buy_stock_cross_chain_v2` directly.
- **`crates/book`**, **`crates/registry`**, **`crates/oracle`**: Standing limit order book (`ShareFloor` invariant), wrapper registry, and SEP-40 multi-oracle median price guard (Stellar Testnet).
- **`crates/dvp-router`** (`ParallaxDvpRouter` — **Lane 2 DTS-Ready**): Zero-custody atomic Delivery-vs-Payment (DvP) router for `AUTH_REQUIRED` / Soroban ERC-3643 regulated equities, ETFs, and U.S. Treasuries (direct wallet-to-wallet settlement + 24/7 collateral mobility swaps).
- **`crates/agent-policy`**, **`crates/batch-router`**, **`crates/deposit-router`**, **`crates/xlm-receiver`**: Batch payouts, atomic 5-tx CCTP batching, muxed deposit routing, and recipient-authorized Circle `CctpForwarder -> Aquarius XLM` payout (Stellar Testnet).
- **`crates/types`**, **`crates/mock-cctp`**, **`crates/mock-aquarius-pool`**: Shared types and deterministic test mocks.

## Prerequisites

- Rust toolchain with `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- Stellar CLI **`30.0.1+`** (`stellar --version` must report `30.x` for `soroban-sdk 30.0.0`)

## Build & Test

```bash
# Run full workspace tests
cargo test --workspace

# Build optimized wasm32v1-none contracts (must stay <= 128 KB each)
stellar contract build

# Build a single contract
stellar contract build --package parallax-agent-vault
```

See [`.deployments/mainnet.json`](../../.deployments/mainnet.json) and [`.deployments/testnet.json`](../../.deployments/testnet.json) for deployed contract IDs and Wasm hashes.
