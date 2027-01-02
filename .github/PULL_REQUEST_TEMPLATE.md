## Linked Issue
Closes #<!-- issue number (one issue per PR) -->

## Summary of Changes
<!-- Concise bullet list of what changed and why -->

## Verification Evidence
<!-- Paste exact command output or Stellar Testnet/Mainnet tx hash -->
- [ ] `cd contracts/soroban && cargo test` passes (if contracts touched)
- [ ] `cd contracts/soroban && cargo build --target wasm32v1-none --release` passes & WASM <= 128 KB
- [ ] `pnpm --filter @parallaxtoken/stellar-sdk test` and `cd apps/web && npx tsc --noEmit` pass
- [ ] `pnpm test:hygiene`, `pnpm test:e2e` and `npx tsx scripts/check_claims.ts` pass
- [ ] Zero hardcoded prices, fake tx hashes, or committed secrets introduced
- [ ] No user funds or keys held: users and agents sign their own transactions
- [ ] Only one issue addressed in this PR
