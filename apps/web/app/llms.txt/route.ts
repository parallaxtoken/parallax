import { STELLAR_MAINNET_CCTP, STELLAR_TESTNET } from '@parallax/registry';

export const revalidate = 3600;

export async function GET() {
  const txt = `# Parallax Protocol — Stellar Protocol 30 ("Bell") Tokenized US Stocks & Stablecoin Cross-Chain Bridge

> Non-custodial US stock & USDC stablecoin execution between Stellar Mainnet (USDC & XLM) and Base Mainnet (*c / USDC), Solana (stocks / USDC), Robinhood Chain (Stock Tokens), and BNB Chain (bStocks) over Circle CCTP V2.

## Live URLs
- Web App: https://web-mu-rosy-80.vercel.app
- Stock Shelf: https://web-mu-rosy-80.vercel.app/app
- Clean USDC & XLM Cross-Chain Swap (Stellar, Base, BSC, Solana): https://web-mu-rosy-80.vercel.app/app/swap
- Protocol 30 Orbit Hub (Zebra Bridge, Two-Way Reverser, Multi-Account Agent Batch, Oracle Guard): https://web-mu-rosy-80.vercel.app/app/orbit
- Permissionless Recovery & Stellar Claim: https://web-mu-rosy-80.vercel.app/app/claim
- MCP Server (Stateless Streamable HTTP, no auth): POST https://web-mu-rosy-80.vercel.app/mcp
  Tools: list_markets, quote_stock_buy, quote_stock_sell, check_oracle_guard, plan_agent_batch, track_transfer,
  and the Parallax Agent tools get_mandate, list_agent_orders, simulate_agent_order, build_agent_order (Stellar Testnet).
- OpenAPI 3.1 Spec: https://web-mu-rosy-80.vercel.app/api/openapi.json
- GitHub: https://github.com/parallaxtoken/parallax
- npm SDK: https://www.npmjs.com/package/@parallaxtoken/stellar-sdk

## Supported Assets
- Flagship US Stocks: NVDA, AAPL, TSLA, MSFT, GOOGL, AMZN, META, SPY, QQQ
- Native Stablecoins & Gas: USDC (Circle CCTP V2 native across Stellar, Base, Solana) & XLM (Stellar SDEX)

## Public HTTP Endpoints (Zero Auth, Non-Custodial)
- GET /api/cctp/quote?ticker=NVDA&amount=5&payAsset=USDC|XLM — Live buy quote (KyberSwap Base + Jupiter Solana + LI.FI BSC + Circle Iris fees)
- GET /api/cctp/reverse-quote?ticker=NVDA|USDC&shares=0.05&sourceChain=base|solana — Live reverse quote (Base Stock or Base USDC -> Stellar USDC/XLM)
- GET /api/cctp/sell?venue=base|robinhood|bsc|solana&ticker=NVDA&shares=0.05 — Live sell quote for every listed stock, paid out on Stellar
- POST /api/cctp/sell — Builds the sale on Robinhood, Binance or Solana; the same transaction pays USDC or XLM to the seller's Stellar wallet
- POST /api/cctp/reverse-build — Builds 1-click atomic Base Mainnet transaction via hardened ParallaxBaseReverseRouter v2 (pinned KyberSwap router + exact-amount approval) or direct Base USDC Circle CCTP V2 burn
- GET /api/cctp/stellar-claim?txHash=0x...&sourceDomain=6 — Checks Circle Iris attestation & live relayer XLM readiness
- POST /api/cctp/stellar-claim — Auto-relays Circle CctpForwarder::mint_and_forward (0 Stellar popups) or builds unsigned Freighter XDR
- GET /api/cctp/status?txHash=<64-hex> — Tracks Stellar Mainnet burn + Horizon archival fallback + Circle Iris state
- GET /api/orbit/bridge-quote?payAsset=XLM&amount=40&destChain=base&destAsset=NVDA|USDC — Zebra-style Stellar -> any wallet quote
- GET /api/oracle/guard?ticker=NVDA — 3-source Multi-Oracle Median Price Guard (250 bps circuit breaker)
- POST /api/agent/batch — Natural-language multi-account payout planner & atomic Stellar multi-op XDR builder

## Verified On-Chain Contracts
- Stellar Mainnet ParallaxCctpEntry: CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3
- Stellar Mainnet Circle CctpForwarder: ${STELLAR_MAINNET_CCTP.cctpForwarder}
- Stellar Mainnet Circle MessageTransmitter: ${STELLAR_MAINNET_CCTP.messageTransmitter}
- Base Mainnet ParallaxBaseReverseRouter v2 (8453, Immutable / Pinned KyberSwap 0x6131…37b5): 0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3
- Base Mainnet ParallaxCctpReceiver (8453): 0x341C73CbD8703F57394c62882F490265392d55eF
- Stellar Testnet Protocol 30 ParallaxOracle (Multi-Oracle Guard): ${STELLAR_TESTNET.parallaxP30OracleContractId}
- Stellar Testnet Protocol 30 ParallaxDepositRouter (Muxed Routes): ${STELLAR_TESTNET.parallaxDepositRouterContractId}
- Stellar Testnet ParallaxAgentVault (Parallax Agent; spends from the owner's own G wallet within a USDC limit): CBKHXSPCKDIHUSJ57M6JHNQQUO5UXZJ2QOFCZVEWPI2KFVXYFPQWAMUK
- Stellar Testnet Protocol 30 ParallaxAgentPolicy (Multi-Account Batch): ${STELLAR_TESTNET.parallaxAgentPolicyContractId}
- Stellar Testnet Protocol 30 ParallaxRouter (Two-Way Stock <-> XLM): ${STELLAR_TESTNET.parallaxRouterContractId}

## Safety Properties
- Parallax never holds user private keys on any public API or MCP endpoint.
- Parallax Agent: the owner's USDC stays in the owner's own Stellar wallet. The agent can only spend within the owner's USDC limit and signed rules, and the stock goes only to the wallet the owner set.
- Base -> Stellar reverse sells enforce Circle CctpForwarder hooks on-chain and pin KyberSwap MetaAggregationRouterV2 as an immutable with exact-amount ERC-20 approvals.
- Direct Solana CCTP burns require and encode the recipient's verified Solana USDC Associated Token Account (ATA) PDA.
- Stellar batch CCTP calls cap at 5 cross-chain burns per transaction to respect Stellar's 16,384-byte contract event limit.
`;
  return new Response(txt, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
