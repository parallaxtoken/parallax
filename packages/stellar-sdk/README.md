# @parallaxtoken/stellar-sdk

Official TypeScript Developer SDK for **Parallax** on Stellar Soroban.

Integrated directly into `apps/web` to prepare and execute non-custodial cross-chain stock purchases (`ParallaxCctpClient`, `ParallaxRouterClient`), standing limit orders (`ParallaxBookClient`), on-chain share multiplier reads (`WrapperRegistryClient`), and Stellar SEP utilities (`Sep10Client`, `Sep38Client`).

---

## Features

- **`ParallaxCctpClient` & `ParallaxRouterClient`**: Typed Soroban v27 transaction builders for `buy_stock_cross_chain` (Circle CCTP V2 entry with 32-byte Solana/EVM recipient + `min_shares_wad` floor) and `swap_asset_to_usdc` (native Stellar XLM SAC → settlement USDC).
- **`ParallaxBookClient` & `WrapperRegistryClient`**: Typed Soroban RPC clients for standing limit orders and live SEP-40 share multiplier reads.
- **ScVal Serialization Utilities**: Bidirectional conversion between TypeScript models and Soroban XDR `ScVal`.
- **SEP-10 & SEP-38 Utilities**: Stellar WebAuth challenge signing/JWT verification and RFQ peg divergence helpers.
- **92 Automated Unit & Fuzz Tests**: Pure TypeScript compiled to modern ESM with full `.d.ts` declarations.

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

### 2. Standing Orders & Share Multipliers (`ParallaxBookClient` & `WrapperRegistryClient`)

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

---

## Exports

- `@parallaxtoken/stellar-sdk` — Main entrypoint (`ParallaxCctpClient`, `ParallaxRouterClient`, `ParallaxBookClient`, `WrapperRegistryClient`, `Sep10Client`, `Sep38Client`)
- `@parallaxtoken/stellar-sdk/contracts` — Contract clients and ScVal serializers
- `@parallaxtoken/stellar-sdk/sep` — SEP-10 & SEP-38 clients
- `@parallaxtoken/stellar-sdk/types` — TypeScript interfaces and enums
- `@parallaxtoken/stellar-sdk/constants` — Network passphrases, contract addresses, and math constants

---

## License

MIT © Parallax Protocol
