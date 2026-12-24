import { NextResponse } from 'next/server';
import { FLAGSHIP_STOCK_TICKERS } from '@parallax/registry';

export const revalidate = 3600;

export async function GET() {
  const spec = {
    openapi: '3.1.0',
    info: {
      title: 'Parallax Protocol API',
      version: '0.3.0',
      description:
        'Non-custodial tokenized US stock execution, two-way Stock <-> XLM/USDC Circle CCTP V2 bridging, 3-source Multi-Oracle Median Guard, and multi-account AI agent batch planning on Stellar Protocol 30.',
    },
    servers: [{ url: 'https://web-mu-rosy-80.vercel.app' }],
    paths: {
      '/api/cctp/quote': {
        get: {
          summary: 'Quote cross-chain US stock buy from Stellar (USDC or XLM)',
          parameters: [
            { name: 'ticker', in: 'query', required: true, schema: { type: 'string', enum: [...FLAGSHIP_STOCK_TICKERS] } },
            { name: 'amount', in: 'query', required: true, schema: { type: 'number' } },
            { name: 'payAsset', in: 'query', schema: { type: 'string', enum: ['USDC', 'XLM'] } },
          ],
          responses: { '200': { description: 'Live multi-chain stock quote breakdown' } },
        },
      },
      '/api/cctp/reverse-quote': {
        get: {
          summary: 'Quote reverse tokenized stock burn (Base/Solana -> Stellar USDC or XLM)',
          parameters: [
            { name: 'ticker', in: 'query', required: true, schema: { type: 'string', enum: [...FLAGSHIP_STOCK_TICKERS] } },
            { name: 'shares', in: 'query', required: true, schema: { type: 'number' } },
            { name: 'sourceChain', in: 'query', schema: { type: 'string', enum: ['base', 'solana'] } },
            { name: 'stellarRecipient', in: 'query', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Live reverse exit quote in Stellar USDC and XLM' } },
        },
      },
      '/api/cctp/stellar-claim': {
        get: {
          summary: 'Check Circle Iris attestation readiness for Base/EVM -> Stellar claims',
          parameters: [
            { name: 'txHash', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'sourceDomain', in: 'query', schema: { type: 'integer', default: 6 } },
          ],
          responses: { '200': { description: 'Attestation and Stellar claim readiness' } },
        },
        post: {
          summary: 'Build unsigned Stellar Soroban MessageTransmitter::receive_message XDR',
          responses: { '200': { description: 'Unsigned Soroban XDR ready for Varial / Freighter signing' } },
        },
      },
      '/api/orbit/bridge-quote': {
        get: {
          summary: 'Zebra-style Stellar -> any wallet exchange quote (Base, Solana, Arbitrum, BSC, X Layer, Stellar)',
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
          summary: 'Stateless Streamable HTTP MCP Server for AI Agents (JSON-RPC 2.0)',
          responses: { '200': { description: 'MCP JSON-RPC 2.0 response' } },
        },
      },
    },
  };
  return NextResponse.json(spec, {
    headers: { 'access-control-allow-origin': '*' },
  });
}
