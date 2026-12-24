import { STELLAR_MAINNET_CCTP, STELLAR_TESTNET } from '@parallax/registry';

export const revalidate = 3600;

export async function GET() {
  const txt = `# Parallax Protocol — Stellar Protocol 30 ("Bell") Tokenized US Stocks & Cross-Chain Bridge

> Non-custodial US stock & RWA execution between Stellar Mainnet (USDC & XLM) and Base Mainnet (*c), Solana (xStocks), BNB Chain (bStocks), and X Layer over Circle CCTP V2.

## Live URLs
- Web App: https://web-mu-rosy-80.vercel.app
- Stock Shelf: https://web-mu-rosy-80.vercel.app/app
- Protocol 30 Orbit Hub (Zebra Bridge, Two-Way Reverser, Multi-Account Agent Batch, Oracle Guard, Passkeys): https://web-mu-rosy-80.vercel.app/app/orbit
- Permissionless Recovery & Stellar Claim: https://web-mu-rosy-80.vercel.app/app/claim
- MCP Server (Stateless Streamable HTTP, no auth): POST https://web-mu-rosy-80.vercel.app/mcp
- OpenAPI 3.1 Spec: https://web-mu-rosy-80.vercel.app/api/openapi.json
- GitHub: https://github.com/parallaxtoken/parallax
- npm SDK: https://www.npmjs.com/package/@parallaxtoken/stellar-sdk

## Supported Flagship US Stocks
NVDA, AAPL, TSLA, MSFT, GOOGL, AMZN, META, SPY, QQQ

## Public HTTP Endpoints (Zero Auth, Non-Custodial)
- GET /api/cctp/quote?ticker=NVDA&amount=5&payAsset=USDC|XLM — Live buy quote from Stellar to Base/Solana/BSC/X Layer
- GET /api/cctp/reverse-quote?ticker=NVDA&shares=0.05&sourceChain=base|solana — Live reverse off-ramp quote (Stock -> Stellar USDC/XLM)
- POST /api/cctp/reverse-build — Builds unsigned 2-phase Base Mainnet swap + Circle CCTP V2 burn transactions
- GET /api/cctp/stellar-claim?txHash=0x...&sourceDomain=6 — Checks Circle Iris attestation for Base -> Stellar claims
- POST /api/cctp/stellar-claim — Builds unsigned Stellar Soroban MessageTransmitter::receive_message XDR
- GET /api/cctp/status?txHash=<64-hex> — Tracks Stellar Mainnet burn + Horizon archival fallback + Circle Iris state
- GET /api/orbit/bridge-quote?payAsset=XLM&amount=40&destChain=base&destAsset=NVDA — Zebra-style Stellar -> any wallet quote
- GET /api/oracle/guard?ticker=NVDA — 3-source Multi-Oracle Median Price Guard (250 bps circuit breaker)
- POST /api/agent/batch — Natural-language multi-account payout planner & atomic Stellar multi-op XDR builder

## Verified On-Chain Contracts
- Stellar Mainnet ParallaxCctpEntry: CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3
- Stellar Mainnet Circle MessageTransmitter: ${STELLAR_MAINNET_CCTP.messageTransmitter}
- Base Mainnet ParallaxCctpReceiver (8453): 0x341C73CbD8703F57394c62882F490265392d55eF
- Stellar Testnet Protocol 30 ParallaxOracle (Multi-Oracle Guard): ${STELLAR_TESTNET.parallaxP30OracleContractId}
- Stellar Testnet Protocol 30 ParallaxDepositRouter (Muxed Routes): ${STELLAR_TESTNET.parallaxDepositRouterContractId}
- Stellar Testnet Protocol 30 ParallaxAgentPolicy (Multi-Account Batch): ${STELLAR_TESTNET.parallaxAgentPolicyContractId}
- Stellar Testnet Protocol 30 ParallaxRouter (Two-Way Stock <-> XLM): ${STELLAR_TESTNET.parallaxRouterContractId}

## Safety Properties
- Parallax never holds private keys of users on any public API or MCP endpoint.
- Solana direct CCTP burns derive and verify the recipient's USDC Associated Token Account (ATA) PDA so funds can never be burned to an unclaimable on-curve wallet address.
- Stellar batch CCTP calls cap at 5 cross-chain burns per transaction to respect Stellar's 16,384-byte contract event limit.
`;
  return new Response(txt, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
