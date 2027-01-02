<p align="center">
  <img src="https://raw.githubusercontent.com/parallaxtoken/parallax/main/docs/media/parallax-logo.png" width="96" alt="Parallax logo" />
</p>

# @parallaxtoken/stellar-sdk

[![npm](https://img.shields.io/npm/v/@parallaxtoken/stellar-sdk)](https://www.npmjs.com/package/@parallaxtoken/stellar-sdk)
[![CI](https://github.com/parallaxtoken/parallax/actions/workflows/ci.yml/badge.svg)](https://github.com/parallaxtoken/parallax/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

The TypeScript SDK for **Parallax**: buy and sell tokenized US stocks from a Stellar wallet, delivered to **Base, Solana, Robinhood Chain or BNB Chain** through Circle CCTP V2, and let **AI agents buy within rules the owner signed on-chain**.

Every builder returns an unsigned transaction: the user's wallet, or the agent's own key, signs. The SDK never holds keys or funds.

```bash
npm install @parallaxtoken/stellar-sdk
```

Clients: `ParallaxAgentVaultClient` (Parallax Agent), `ParallaxCctpClient` and `ParallaxRouterClient` (cross-chain buys), `ParallaxBookClient` (standing orders), `WrapperRegistryClient` (share multipliers), `Sep10Client` and `Sep38Client` (Stellar SEPs). Node.js 22+, `@stellar/stellar-sdk` 17.

---

## Features

- **`ParallaxAgentVaultClient`**: the Parallax Agent. Builders for the owner's USDC spending limit, mandates, plans, agent orders and plan runs; dry runs with named contract errors; reads (`spendable`, `getMandate`, `pending`, `plans`). Plus `fetchCircleForwardFee` (Circle's live forwarding fee, in stroops) and `evmRecipient32`.
- **`ParallaxCctpClient` & `ParallaxRouterClient`**: Typed Soroban transaction builders for `buy_stock_cross_chain_v2`, `buy_stock_cross_chain_with_xlm`, `buy_stock_cross_chain` (Circle CCTP V2 entry with 32-byte Solana/EVM recipient + `min_shares_wad` floor) and `swap_asset_to_usdc` (native Stellar XLM SAC → settlement USDC).
- **`ParallaxBookClient` & `WrapperRegistryClient`**: Typed Soroban RPC clients for standing limit orders and live SEP-40 share multiplier reads.
- **ScVal Serialization Utilities**: Bidirectional conversion between TypeScript models and Soroban XDR `ScVal`.
- **SEP-10 & SEP-38 Utilities**: Stellar WebAuth challenge signing/JWT verification and RFQ peg divergence helpers.
- **Offline unit and fuzz tests** (`pnpm test`): pure TypeScript compiled to modern ESM with full `.d.ts` declarations.

---

## Quickstart

### 1. Cross-Chain Stock Buy (`ParallaxCctpClient` & `ParallaxRouterClient`)

```typescript
import {
  ParallaxCctpClient,
  ParallaxRouterClient,
  STELLAR_TESTNET_PASSPHRASE,
} from '@parallaxtoken/stellar-sdk';

const router = new ParallaxRouterClient({
  contractId: 'CBWWSPN2I662A5MB2RKZ55I7YCATWQJXDWFYATLF2SK3N5WAVA6DNZP5',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
});

// Optional: swap native XLM SAC -> settlement USDC on Stellar
const swapTx = await router.prepareSwapAssetToUsdcTx({
  user: 'G...',
  assetInContractId: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  amountInStroops: 400_0000000n,
  minUsdcOutStroops: 35_0000000n,
});

const cctp = new ParallaxCctpClient({
  contractId: 'CAKKM3V7OS7X5I76GNWHUCU4243KBCZ3G6CKGXEV34MZCIBYUJCBLT37',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
});

// Prepare cross-chain USDC burn with destination wallet & share floor
const burnTx = await cctp.prepareBuyStockCrossChainTx({
  user: 'G...',
  amountStroops: 100_0000000n,
  destinationDomain: 5, // Solana
  routeMode: 1,
  mintRecipient32: new Uint8Array(32), // 32-byte Solana pubkey or left-padded EVM address
  ticker: 'NVDA',
  minSharesWad: 730_000_000_000_000_000n,
  maxFeeStroops: 500_000n,
  maxWrapperFeeStroops: 5_000_000n,
  approvalExpirationLedger: 1_000_000,
  deadlineSec: BigInt(Math.floor(Date.now() / 1000) + 3600),
});
```

### 2. Parallax Agent (`ParallaxAgentVaultClient`)

The owner's USDC stays in the owner's own wallet. The owner sets a spending limit and the rules once; the agent then signs its own orders.

```typescript
import {
  AGENT_VAULT_TESTNET,
  CIRCLE_USDC_SAC_TESTNET,
  ParallaxAgentVaultClient,
  RouteMode,
  evmRecipient32,
  fetchCircleForwardFee,
} from '@parallaxtoken/stellar-sdk';

const vault = new ParallaxAgentVaultClient({ contractId: AGENT_VAULT_TESTNET });
const wallet = evmRecipient32('0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1');

// Owner: a 20 USDC spending limit on their own wallet, then the agent's rules.
const limitOp = vault.buildSpendingLimitOp({
  usdcContractId: CIRCLE_USDC_SAC_TESTNET,
  owner: 'G...OWNER',
  limitStroops: 20_0000000n,
  liveUntilLedger: currentLedger + 100_000,
});
const mandateOp = vault.buildGrantMandateOp('G...OWNER', 'G...AGENT', {
  maxOrderUsdc: 10_0000000n,
  dailyCapUsdc: 30_0000000n,
  maxOrdersPerDay: 5,
  approvalAboveUsdc: 8_0000000n,
  priceLimits: { NVDA: 300_0000000n },
  route: {
    destinationDomain: 6,
    routeMode: RouteMode.DirectBase,
    mintRecipient32: wallet,
    deliveryRecipient32: wallet,
    maxForwardFee: 1_000_000n, // 0.10 USDC ceiling
    minFinalityThreshold: 1000,
    maxFeeUsdc: 5_000_000n, // 0.50 USDC
  },
  expiresAt: BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400),
});

// Agent: dry-run, then build an unsigned order with Circle's live forwarding fee.
const forwardFee = await fetchCircleForwardFee(6);
const op = vault.buildExecuteAgentBuyOp({
  owner: 'G...OWNER', agent: 'G...AGENT', ticker: 'NVDA',
  amountUsdc: 5_0000000n, minSharesWad: 0n, forwardFee,
});
const verdict = await vault.simulate(op); // { ok: true, result } or { ok: false, error: 'AllowanceTooLow' }
const unsignedXdr = await vault.prepare('G...AGENT', op); // sign with the agent key, then submit
```

### 3. Standing Orders & Share Multipliers (`ParallaxBookClient` & `WrapperRegistryClient`)

```typescript
import { ParallaxBookClient, WrapperRegistryClient } from '@parallaxtoken/stellar-sdk';

const book = new ParallaxBookClient();
const paused = await book.isPaused();

const registry = new WrapperRegistryClient();
const wrapper = await registry.getWrapperAt('NVDA', 0);
const unitWad = await registry.getSharesPerToken(wrapper.token);
```

---

## Verified Stellar Testnet Contracts (`.deployments/testnet.json`)

| Contract | Testnet Contract ID |
|----------|---------------------|
| **ParallaxCctpEntry** | `CAKKM3V7OS7X5I76GNWHUCU4243KBCZ3G6CKGXEV34MZCIBYUJCBLT37` |
| **MockCctpMessenger** | `CBNVUPC44B2JWP3MUSC2VIGRLT2WA6EM4L657HCTXISVFIQ33XMURETI` |
| **ParallaxRouter** | `CBWWSPN2I662A5MB2RKZ55I7YCATWQJXDWFYATLF2SK3N5WAVA6DNZP5` |
| **ParallaxBook** | `CBQBFMUKKWW5P6Y37NKRM77PSGZGAGXQKUE2LWKVJ34MUFGYY2OPES4G` |
| **WrapperRegistry** | `CCMRGJKG2OCHEK47CIWYDEMJIEXGFGZR3MSHCC3JFQSJ3AM55II5ZIZ4` |
| **ParallaxOracle (SEP-40)** | `CBTJKZKIOEJUV2ELX7L3NB6D3W2KT7OPLBRGT2ZIC3TORNJFPMF54L42` |
| **Native XLM SAC** | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| **Circle Testnet USDC SAC** | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| **ParallaxAgentVault** | `CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK` |
| **ParallaxCctpEntry (Circle sandbox)** | `CC5JH55BDAF3ZOMUPXQE5I6ENN6DAQGGRB2MIVFGOWUBN537VRCRBGIA` |

---

## Exports

- `@parallaxtoken/stellar-sdk` — Main entrypoint (`ParallaxCctpClient`, `ParallaxAgentVaultClient`, `ParallaxRouterClient`, `ParallaxBookClient`, `WrapperRegistryClient`, `Sep10Client`, `Sep38Client`)
- `@parallaxtoken/stellar-sdk/contracts` — Contract clients and ScVal serializers
- `@parallaxtoken/stellar-sdk/sep` — SEP-10 & SEP-38 clients
- `@parallaxtoken/stellar-sdk/types` — TypeScript interfaces and enums
- `@parallaxtoken/stellar-sdk/constants` — Network passphrases, contract addresses, and math constants

---

## License

MIT © Parallax Protocol
