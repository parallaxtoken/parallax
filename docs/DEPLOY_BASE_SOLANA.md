# Production Deployment Runbook: Base Mainnet (#2) & Solana Mainnet (#3)

This guide covers exact step-by-step commands to deploy the two cross-chain destination receivers built in this repository:
1. **Base Mainnet (`8453`)**: `WrapperRegistry` + `ParallaxCctpReceiver` (`contracts/script/DeployBaseCctp.s.sol`)
2. **Solana Mainnet-Beta**: `parallax_cctp_forwarder` (`contracts/solana/programs/parallax_cctp_forwarder`)

---

## Part 1 — Base Mainnet CCTP Receiver (`contracts/src/ParallaxCctpReceiver.sol`)

### Prerequisites
- Install Foundry (`forge` & `cast`):
  ```bash
  curl -L https://foundry.paradigm.xyz | bash
  foundryup
  ```
- Fund a dedicated deployer wallet with ~`0.005 ETH` on Base Mainnet (and Base Sepolia ETH for staging).
- Import your deployer key into Foundry's encrypted keystore (never commit raw private keys):
  ```bash
  cast wallet import parallax-base-deployer --interactive
  ```
- Export RPC URLs, BaseScan API key, and your Base Safe multisig address:
  ```bash
  export BASE_SEPOLIA_RPC_URL="https://sepolia.base.org"
  export BASE_MAINNET_RPC_URL="https://mainnet.base.org"
  export BASESCAN_API_KEY="<your-basescan-api-key>"
  export BASE_SAFE_MULTISIG="0x<your-base-safe-multisig>"
  ```

### Step 1: Run Full Solidity Test Suite Locally
```bash
cd contracts
forge test -vvv
```
Confirms `ParallaxCctpReceiverTest` and `DeployBaseCctpTest` pass 100%.

### Step 2: Dry-Run Deploy on Base Sepolia (`84532`)
```bash
cd contracts
forge script script/DeployBaseCctp.s.sol \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" \
  --account parallax-base-deployer \
  --broadcast --verify \
  --etherscan-api-key "$BASESCAN_API_KEY"
```
Verify both `WrapperRegistry` and `ParallaxCctpReceiver` on Base Sepolia BaseScan and test `registerIntent` → `fillIntent` and `claimRefund`.

### Step 3: Deploy & Verify on Base Mainnet (`8453`)
```bash
cd contracts
forge script script/DeployBaseCctp.s.sol \
  --rpc-url "$BASE_MAINNET_RPC_URL" \
  --account parallax-base-deployer \
  --broadcast --verify \
  --etherscan-api-key "$BASESCAN_API_KEY"
```

### Step 4: Post-Deploy Handover & Manifest Update
1. Accept `WrapperRegistry` 2-step ownership (`acceptOwnership()`) from your `BASE_SAFE_MULTISIG` Safe.
2. Register verified Base Mainnet tokenized stock wrappers via `WrapperRegistry.addWrapper(...)` from the Safe.
3. Record the deployed `WrapperRegistry` and `ParallaxCctpReceiver` addresses in `.deployments/mainnet.json` (`destinationReceivers.baseMainnetCctpReceiver.address`).

---

## Part 2 — Solana Mainnet CCTP Forwarder (`contracts/solana/`)

### Prerequisites
- Install Rust + Solana CLI (Agave) + Anchor CLI (`0.30.1`) — on Windows, run inside **WSL2 Ubuntu**:
  ```bash
  sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"
  cargo install --git https://github.com/coral-xyz/anchor avm --force
  avm install 0.30.1 && avm use 0.30.1
  ```
- Dedicated Solana deployer keypair (`~/.config/solana/parallax-deployer.json`) funded with ~`3–4 SOL` on Mainnet-Beta.

### Step 1: Sync Program ID, Build & Test on Localnet
```bash
cd contracts/solana
anchor keys sync
anchor build
anchor test
```
Confirms `register_intent`, permissionless `claim_refund`, non-owner rejection, and untrusted router rejection pass 100%.

### Step 2: Stage on Solana Devnet
```bash
solana config set --url devnet
solana airdrop 4
anchor deploy --provider.cluster devnet
```

### Step 3: Verifiable Build & Deploy to Solana Mainnet-Beta
```bash
solana config set --url mainnet-beta
anchor build --verifiable
anchor deploy --provider.cluster mainnet
```

### Step 4: Verify Source & Transfer Upgrade Authority to Squads Multisig
```bash
solana-verify verify-from-repo \
  --program-id <PROGRAM_ID> \
  https://github.com/parallaxtoken/parallax \
  --mount-path contracts/solana

solana program set-upgrade-authority <PROGRAM_ID> \
  --new-upgrade-authority <SQUADS_MULTISIG_PUBKEY>
```
Record `<PROGRAM_ID>` in `.deployments/mainnet.json` (`destinationReceivers.solanaMainnetForwarder.programId`).
