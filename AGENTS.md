# AGENTS.md — Parallax Protocol (Stellar Protocol 30 "Bell")

This file gives autonomous coding agents, evaluators, and hackathon judges the exact repo map, build commands, environment variable contract, and live on-chain addresses needed to build, test, and verify Parallax Protocol in one pass.

---

## Quick Verification (One Command)

```bash
# Install workspace packages
pnpm install

# Build SDK + run full automated verification (Manifests, Live Mainnet Burn, Auto-Settler, Live Quotes, WASM <= 128 KB)
pnpm verify:judge
```

### Full Local Test & Build Suite

```bash
# 1. Soroban Protocol 30 Rust contracts (soroban-sdk 30.0.0, stellar-cli 30.0.1)
cd contracts/soroban
cargo test --workspace
stellar contract build --package parallax-cctp-entry --optimize
cd ../..

# 2. TypeScript SDK + CCTP Envelope Parser + Web typecheck + Hygiene + E2E + Claims ledger
pnpm --filter @parallaxtoken/stellar-sdk build
pnpm --filter @parallaxtoken/stellar-sdk test
pnpm exec tsx --test apps/web/lib/__tests__/cctpEnvelope.test.ts
pnpm --filter @parallax/web typecheck
pnpm test:hygiene
pnpm exec tsx scripts/check_claims.ts

# 3. Terminal CLI Checkout, Reverse Stock->XLM, Multi-Account Agent Batch, & Guard Inspector
pnpm parallax:cli quote --ticker NVDA --amount 5 --pay USDC
pnpm parallax:cli reverse --ticker NVDA --shares 0.05 --source base
pnpm parallax:cli batch --prompt "Send 5 USDC of NVDA to 0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1 and 10 XLM to GDRDVM5UVXUY4YFUHE66RAQNTUHEEG2F5DWV2Z2MKPZASFKBTS2RGO3X"
pnpm parallax:cli guard --ticker NVDA
pnpm parallax:cli verify

# 4. Run Web App Locally (http://localhost:3000)
pnpm dev
```

---

## Live On-Chain Addresses & Verified Evidence

### Stellar Mainnet (Production)
- **Live App:** `https://web-mu-rosy-80.vercel.app`
- **Dedicated USDC/XLM Swap UI:** `https://web-mu-rosy-80.vercel.app/app/swap`
- **Parallax Agent UI (Multi-Account Payouts):** `https://web-mu-rosy-80.vercel.app/app/orbit`
- **`ParallaxCctpEntry` v2 (Protocol 30 · 1-Sig USDC & Dual-Mode Aquarius XLM):** `CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3`
  - v2 WASM Hash (`27.6 KB`, 16 exports): `771438cc5af94e386ece251679013e443351a3571376da3c05f47618fdce1d45`
  - WASM Upload Tx (`2026-12-28`): `44846e5a6eab470670874285e2aa9c3f9d4eb0efa5d06fc74bd3bc70e9fe3381`
  - In-Place Upgrade Tx (`2026-12-28`): `112ba8bf6adc997001a13bc17c78187ff5073118ad287b62c5e7ea1ed5061642`
  - Pinned Mainnet Aquarius XLM/USDC Pool (`0.05%` fee): `CA6PUJLBYKZKUEKLZJMKBZLEKP2OTHANDEOWSFF44FTSYLKQPIICCJBE`
  - `set_xlm_swap_pool` Tx (`2026-12-28`): `34a58cbaad64cfe7bfac0a4660dfa55263c9968dbf903e2d59d7394ee37ef214`
- **`ParallaxRouter`:** `CDAB7RYZNXUPLWCHVRJW6SC3EGH4NR6PSU2IZSEOUEEIFKQ5CYDUS3M6`
- **Base Mainnet `ParallaxCctpReceiver` (`8453`):** `0x341C73CbD8703F57394c62882F490265392d55eF`
- **Base Mainnet `ParallaxBaseReverseRouter` v2 (`8453`, 1-Click Atomic Stock → Stellar CCTP V2 Router, Immutable / Pinned KyberSwap Router, EIP-5792 v2.0.0 batching):** `0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3`
- **Verified LIVE Zero-Freighter-Popup Direct-to-XLM Round-Trip (`2026-12-28`, `2m 25s`, `0` Stellar clicks on sell):**
  - Forward — **1-Signature Contract-Swap Buy (`use_contract_swap = true`):** `b301194dd6913c6cee8a4c1e0042c13aa30a20d319f75e18f9a89d1234263bdc` (`2.745212 USDC` burned) → Base Mint `0x49404af1b3f36e151a8dc34274de0e5320146b12a6e6ef6cafec1f0f3cc72d5e`
  - Reverse — **Base Sell with Signed `PXLM` Destination:** `0xb7424ecdc0bc24b59df891453a4663ebd0b696202e03530bc9bb42e941364079` (Block `76395290`) → Auto `CctpForwarder` `b240d17cd86c4f59de264e420e8991d383d9ea6aef9a676678a0b657846b3892` → **Direct `24.3015306 XLM` Deposit to `GAUHMVC…IKH`:** `d6a1a8a535681fb20932f587549b30e47c5968efb6bee78293e644c5ff089dab`
- **Verified LIVE 1-Signature v2 Mainnet Round-Trip (`2026-12-28`, `20 XLM → 0.01528821 NVDAc → 2.1266 USDC → 19.3286 XLM`, 4m):**
  - Forward 1 — **1-Signature Stellar Mainnet `XLM → Aquarius → CCTP` Burn (`20.00 XLM → 2.1923940 USDC`, zero SEP-53):** `b86a79c7b7c7cd91f898c726f23be8a7043eed26b77ba04da9db19c8727f0d84` (Ledger `66234932`, gas `0.00436 XLM`)
  - Forward 2 — Circle CCTP V2 Base Mint (`2.128394 USDC` net): `0x200489852559e4363de7771b8ec1924f720951240651e2a19b05de20f5d32d65` (Block `76378906`)
  - Forward 3 — Base Real Stock Auto-Delivery (`0.01528821 NVDAc` → `0x7BA4…F4B1`): `0x8ca6f2628333d366446877f81cd5f1bf1c66cf4c9e3ff48264f3939227ce907a` (Block `76378977`)
  - Reverse 4 — `ParallaxBaseReverseRouter` v2 Sell (`0.01528821 NVDAc` → USDC burned to `CctpForwarder`): `0xe110187be249faf5dac9909e3d15afccb10992f89c652d7136ca48228e3000b7` (Block `76379626`)
  - Reverse 5 — Zero-Popup Auto-Relayed Stellar `CctpForwarder::mint_and_forward` (`2.12657 USDC` → `GAUHMVC…IKH`): `2b79af81d483415e8f3b7381caf72cbb3eed31aa2d12ae794240ef59fc5df3f1` (Ledger `66234965`)
  - Reverse 6 — Stellar SDEX (`2.12657 USDC → 19.3285931 XLM`): `197030d557fd400ce8c9b07a390547734df4cfa789138f49240b222c7ea72097` (Ledger `66234981`)
- **Earlier Verified End-to-End Two-Way Mainnet Round-Trip Proof (`2026-12-24`, `20 XLM → 0.01623505 NVDAc → 2.287046 USDC → 19.0812 XLM`, 3m 45s):**
  - Forward 1 — Stellar SDEX (`20.00 XLM → 2.3939 USDC`): `236c6e90d91b20f22bc2e9a39c8850abe55fcb856b58b0e7d9e0349b889a3a76` (Ledger `66173260`)
  - Forward 2 — Stellar Burn (`2.3413 USDC`): `aa4645d675b81736871a3d8ba1f2e4d6faf55c390eb46a6dc666122b67889d56` (Ledger `66173264`)
  - Forward 3 — Circle CCTP V2 Base Mint (`2.288629 USDC`): `0xf3fc5a7597f4b5a3739166313adb613aa579c6cea17f89baeeec2ce3674e276c`
  - Forward 4 — Base Real Stock Auto-Delivery (`0.01623505 NVDAc` → `0x7BA4…F4B1`): `0x08e0486d631a522c3e3fcb1630bc60cb7b714132e50952cbdd98e38debe0d716`
  - Reverse 5 — 1-Click `ParallaxBaseReverseRouter` v2 (`0.01623505 NVDAc → 2.287343 USDC` burned to `CctpForwarder`): `0x26b4d19d040b43c63a9d206e933331d7ae518935bc636053997dfa850672ffea`
  - Reverse 6 — Zero-Popup Stellar `CctpForwarder::mint_and_forward` (`2.287046 USDC` → `GAUHMVC…IKH`): `19fb9e26606b0127a1608f94b52ae8cb4e9c9942988c7523dcbb955c77aa743d` (Ledger `66173299`)
  - Reverse 7 — Stellar SDEX (`2.2848 USDC → 19.0812 XLM`): `9191caedad4438ff8b420f8c051824721a5e0397586d873c5f1d9396a507ab73` (Ledger `66173305`)
- **Earlier Mainnet Stock Proof (`NVDAc`):**
  - Stellar Burn + SEP-53 Intent: `b3fc4710d2fd5232ca0dc508465caf33dadc08cedb9a393961545682fa39ef51` (Ledger `65855878`)
  - Circle CCTP V2 Base Mint: `0xc329c244b3c8f7c1008c477eb7b4f6d143f79ec16f3e931b09cd9d3706cd96be`
  - Base Mainnet Real Stock Auto-Swap (`0.00659544 NVDAc`): `0x5325df23e4a8867470c9f26b1c7c3bbf84b05142a88c1401b6d05c6d009dc5e5`

### Stellar Testnet — Protocol 30 ("Bell" / `soroban-sdk 30.0.0`, `wasm32v1-none`)
- **`ParallaxAgentVault` (Parallax Agent; owner's USDC stays in the owner's wallet under a spending limit):**
  - Contract ID: `CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK`
  - WASM Hash: `c162114867d7aed40359afa8fe51766292e3ba4eca70215033580fd65dc790db`
  - Agent buy, approved large order and plan run delivered on Base Sepolia: see [`EVIDENCE.md`](EVIDENCE.md)
- **`ParallaxOracle` v2 (3-Source Multi-Oracle Median Price Guard):**
  - Contract ID: `CDJLRUJIKHPMUQ5EK3HUBYS2NJMP7PYKPFGSQ5DHQPAFU2GLIBISLQ46`
  - WASM Hash: `f38212cdf057dfa4c1f310710bb36a26e0a7164f41dfd943c03be72ead791ebf` (`13.0 KB`)
  - Live Invocation (`set_price`): `1b02aea122a86a937b3d1c3e4bf9c65fa94d305ebbb966a93c487d533556af83`
- **`ParallaxDepositRouter` (Muxed-Contract Auto-Buy Router):**
  - Contract ID: `CDIZM36YYPIYPH2GOSL26S36HAE4QK6CCKXOF4DAXA5MYQFQQHK2CJ4U`
  - WASM Hash: `768acb9e6c61fab5b022cd4a6e728de9fbe14d03a6787598a2db6d0496a32625` (`11.2 KB`)
  - Live Invocation (`register_route` #4242): `c7d97e8f135fc94b172fb432d09cf905a0f13b43b60169858cb7434c9db45445`
- **`ParallaxAgentPolicy` v2 (Delegated Multi-Recipient Batch Agent Policy Vault):**
  - Contract ID: `CCFHQJU4FPVP4CRYPJIGTOXV25POOSPLUK7REXOX53JFLBTBBT4RR2ZU`
  - WASM Hash: `a3ecae920112aaaebc543acbcb2134bb265a0b549f48e569193da36a5f52bc00` (`15.3 KB`)
  - Live Atomic Multi-Recipient Payout (`execute_agent_batch_payout`, 2 accounts in 1 tx): `a6e4d0312350452dbd71251f540a36ff7d358a5efc149671d015ecfd2a246214`
- **`ParallaxRouter` (Two-Way Stock ⇄ XLM Reverser):**
  - Contract ID: `CBARYJ24ZC6JB3XZCOTA6TQ7H7LJPLZGEWGB5S74EMRMZJJKAIBVM5FL`
  - WASM Hash: `afa0e1b1e15eb1f0245b623287fef871bab5cd901a0160a9cc632467d258e08d` (`11.7 KB`)
  - Live Reverse Stock Burn (`burn_stock_to_xlm`, `0.10 pNVDA -> 100 XLM`): `18990a640f3486ce5c7dc4998a51abb7d141910c3ea5df5dacce6347e7586058`
- **`ParallaxBatchRouter` (Immutable Zero-Admin 5-Tx Atomic CCTP Batch Router):**
  - Contract ID: `CA2FUX2SCMZD4Z525WKAZB2SE3WGIBMO43UHHXHHNUORM2EZXX22RLET`
  - WASM Hash: `be980252f76c4755b46ff9ea10bff6207fccc8fc168b888eac0c260dfca630d0` (`3.8 KB`)
  - Deploy Tx: `3c6315d2e4c21a97955623f2d9023e5bcaa04139f13566609960f2578b0d3e5e`
- **`ParallaxCctpEntry` v2 Testnet Sandbox (Live Circle Testnet CCTP V2 + `MockAquariusPool` 4-Path Iris Audit):**
  - Sandbox Contract ID: `CC5JH55BDAF3ZOMUPXQE5I6ENN6DAQGGRB2MIVFGOWUBN537VRCRBGIA` (`MockAquariusPool`: `CAOZQB7HVMRDPBAKKGC3ASCZLXZZYLTZU6JYMMQDRCJWGTDCFNMMOVGA`)
  - v1 → v2 Upgrade Tx: `83561d26…3bad860`
  - 4 Circle Iris-Confirmed (`CONFIRMED` on Base Sepolia) Live Burns: v1 regression (`184e6108…77a162f`), 1-sig USDC v2 (`be04b8dd…bba1831`), 1-sig XLM Approach 1 (`17fe8834…bb4c81d`), 1-sig XLM Approach 2 on 0-USDC-trustline wallet (`3de600bd…d01a2a9`)

### AI Agent & Developer Discovery (Stateless, Zero-Auth, Non-Custodial)
- **MCP Server (Streamable HTTP JSON-RPC 2.0):** `POST https://web-mu-rosy-80.vercel.app/mcp` (`list_markets`, `quote_stock_buy`, `quote_stock_sell`, `check_oracle_guard`, `plan_agent_batch`, `track_transfer`, and the Parallax Agent tools `get_mandate`, `list_agent_orders`, `simulate_agent_order`, `build_agent_order`)
- **Agent Manifest (`llms.txt`):** `GET https://web-mu-rosy-80.vercel.app/llms.txt`
- **OpenAPI 3.1 Spec:** `GET https://web-mu-rosy-80.vercel.app/api/openapi.json`
- **Permissionless Base → Stellar CCTP Claim:** `POST https://web-mu-rosy-80.vercel.app/api/cctp/stellar-claim` & `/app/claim`

---

## Environment Variables (No Secrets Committed)

All read-only endpoints, quotes, oracle guard, and `/app/orbit` work with **zero environment variables** locally. Optional server env vars for full settlement & Testnet fee sponsorship:

| Variable | Scope | Purpose |
| :--- | :--- | :--- |
| `DEPLOYER_PRIVATE_KEY` | Server (Mainnet) | Base Mainnet auto-settler EOA key for `/api/cctp/settle` |
| `SOLANA_SETTLER_PRIVATE_KEY` | Server (Mainnet) | Optional Solana xStocks auto-settler keypair |
| `STELLAR_MAINNET_RELAYER_SECRET` | Server (Mainnet) | Optional funded Stellar Mainnet keypair sponsoring `CctpForwarder::mint_and_forward` auto-delivery in `/api/cctp/stellar-claim` |
| `NEXT_PUBLIC_CONVEX_URL` | Client/Server | Convex deployment URL for Circle Iris budget & atomic settlement locks |
| `JUPITER_API_KEY` | Server | Optional Jupiter v2 API key for Solana xStocks quotes |
| `NEXT_PUBLIC_STELLAR_P30_ORACLE_ID` | Client | Override default Testnet Protocol 30 `ParallaxOracle` ID |
| `NEXT_PUBLIC_STELLAR_DEPOSIT_ROUTER_ID` | Client | Override default Testnet Protocol 30 `ParallaxDepositRouter` ID |
| `NEXT_PUBLIC_STELLAR_AGENT_POLICY_ID` | Client | Override default Testnet Protocol 30 `ParallaxAgentPolicy` ID |

---

## Architecture & Safety Rules

- **Soroban Auth Invariants:** Every state-mutating Soroban entrypoint enforces explicit `require_auth()` and deterministic unit tests asserting `env.auths()`.
- **No Memos on Soroban:** Mainnet 1-signature v2 & XLM entry points (`buy_stock_cross_chain_v2`, `buy_stock_cross_chain_with_xlm`) bind `delivery_recipient: BytesN<32>` directly inside the signed Soroban transaction envelope (verified by `apps/web/lib/cctpEnvelope.ts` with pinned contract ID `CBI5…IZO3`); legacy v1 retains off-chain **SEP-53** signature verification (never Classic memos on Soroban `InvokeHostFunction` transactions).
- **10-Stroop Canonicalization:** Stellar USDC uses 7 decimals; EVM/Solana CCTP USDC uses 6 decimals. All CCTP burn and muxed-deposit amounts floor to multiples of `10` stroops so zero dust is lost.
- **No Unverified Claims:** Run `pnpm exec tsx scripts/check_claims.ts` after modifying `README.md`.
