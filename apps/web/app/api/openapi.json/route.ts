import { NextResponse } from 'next/server';
import { FLAGSHIP_STOCK_TICKERS } from '@parallax/registry';

export const revalidate = 3600;

export async function GET() {
  const spec = {
    openapi: '3.1.0',
    info: {
      title: 'Parallax Protocol API',
      version: '0.4.0',
      description:
        'Tokenized US stock & USDC stablecoin execution, 1-click atomic Base <-> Stellar Circle CCTP V2 bridging via CctpForwarder, 3-source Multi-Oracle Median Guard, and multi-account AI agent batch planning on Stellar Protocol 30. Stock delivery passes through a Parallax settler wallet (see SECURITY.md).',
    },
    servers: [{ url: 'https://web-mu-rosy-80.vercel.app' }],
    paths: {
      '/api/cctp/quote': {
        get: {
          summary: 'Quote cross-chain US stock or USDC buy from Stellar (USDC or XLM)',
          parameters: [
            { name: 'ticker', in: 'query', required: true, schema: { type: 'string', enum: [...FLAGSHIP_STOCK_TICKERS] } },
            { name: 'amount', in: 'query', required: true, schema: { type: 'number' } },
            { name: 'payAsset', in: 'query', schema: { type: 'string', enum: ['USDC', 'XLM'] } },
          ],
          responses: { '200': { description: 'Live multi-chain stock & USDC quote breakdown (KyberSwap Base + Jupiter Solana + LI.FI BSC)' } },
        },
      },
      '/api/cctp/reverse-quote': {
        get: {
          summary: 'Quote reverse tokenized stock or Base USDC transfer (Base/Solana -> Stellar USDC or XLM)',
          parameters: [
            { name: 'ticker', in: 'query', required: true, schema: { type: 'string', enum: ['USDC', ...FLAGSHIP_STOCK_TICKERS] } },
            { name: 'shares', in: 'query', required: true, schema: { type: 'number' } },
            { name: 'sourceChain', in: 'query', schema: { type: 'string', enum: ['base', 'solana'] } },
            { name: 'stellarRecipient', in: 'query', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Live reverse exit quote in Stellar USDC and XLM' } },
        },
      },
      '/api/cctp/reverse-build': {
        post: {
          summary: 'Build 1-click atomic Base stock sell (ParallaxBaseReverseRouter v2) or direct Base USDC CCTP V2 burn into Stellar CctpForwarder',
          responses: { '200': { description: 'Unsigned exact-approval + atomic Base transaction(s)' } },
        },
      },
      '/api/cctp/stellar-claim': {
        get: {
          summary: 'Check Circle Iris attestation readiness & live Stellar auto-relayer balance',
          parameters: [
            { name: 'txHash', in: 'query', schema: { type: 'string' } },
            { name: 'sourceDomain', in: 'query', schema: { type: 'integer', default: 6 } },
          ],
          responses: { '200': { description: 'Attestation and Stellar auto-relayer readiness' } },
        },
        post: {
          summary: 'Auto-relay Circle CctpForwarder::mint_and_forward (0 Stellar popups) or build unsigned Freighter XDR',
          responses: { '200': { description: 'Delivered Stellar tx hash or unsigned Soroban XDR' } },
        },
      },
      '/api/orbit/bridge-quote': {
        get: {
          summary: 'Zebra-style Stellar -> any wallet stock & stablecoin exchange quote (Base, Solana, BSC, Stellar)',
          responses: { '200': { description: 'Multi-chain delivery quote and address check' } },
        },
      },
      '/api/oracle/guard': {
        get: {
          summary: '3-source Multi-Oracle Median Price Guard (250 bps circuit breaker)',
          parameters: [
            { name: 'ticker', in: 'query', required: true, schema: { type: 'string', enum: [...FLAGSHIP_STOCK_TICKERS] } },
          ],
          responses: { '200': { description: 'Median price, spread in bps, and PASS/HALT verdict' } },
        },
      },
      '/api/agent/batch': {
        post: {
          summary: 'Natural-language multi-account payout planner & atomic Stellar multi-op XDR builder',
          responses: { '200': { description: 'Policy verdict, parsed legs, and atomic Stellar XDR' } },
        },
      },
      '/mcp': {
        post: {
          summary:
            'Stateless Streamable HTTP MCP Server for AI Agents (JSON-RPC 2.0). Includes the Parallax Agent tools get_mandate, list_agent_orders, simulate_agent_order and build_agent_order (Stellar Testnet, unsigned only).',
          responses: { '200': { description: 'MCP JSON-RPC 2.0 response' } },
        },
      },
    },
  };
  return NextResponse.json(spec, {
    headers: { 'access-control-allow-origin': '*' },
  });
}
