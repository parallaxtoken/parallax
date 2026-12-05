# Parallax Solana CCTP V2 Forwarder (`parallax_cctp_forwarder`)

Non-custodial Solana Anchor program that mirrors `contracts/src/ParallaxCctpReceiver.sol` on Base:

- **`register_intent`**: Escrows CCTP-minted native Solana USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) under a deterministic PDA (`["intent", transfer_id]`, `["escrow", transfer_id]`).
- **`fill_intent`**: Executes a CPI swap strictly through canonical **Jupiter v6** (`JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4`), asserts `owner_stock_ata` received at least `min_tokens_out`, enforces `escrow_usdc.amount == 0` (zero residual custody), and closes the escrow account.
- **`claim_refund`**: Permissionless recovery callable exclusively by `intent.owner` at any time while open to withdraw 100% of native USDC directly to `owner_usdc_ata`.

## Build, Test & Deploy (Anchor 0.30.1 + Solana CLI / Agave)

```bash
cd contracts/solana

# 1. Generate & sync a fresh program keypair
anchor keys sync

# 2. Build & run localnet tests
anchor build
anchor test

# 3. Deploy to Solana Devnet (staging dry run)
solana config set --url devnet
solana airdrop 4
anchor deploy --provider.cluster devnet

# 4. Verifiable build & deploy to Solana Mainnet-Beta (~2.5-4 SOL rent)
solana config set --url mainnet-beta
anchor build --verifiable
anchor deploy --provider.cluster mainnet

# 5. Transfer upgrade authority to Squads multisig
solana program set-upgrade-authority <PROGRAM_ID> --new-upgrade-authority <SQUADS_MULTISIG>
```
