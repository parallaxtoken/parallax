import {
  BASE_VERIFIED_STOCKS,
  FLAGSHIP_STOCK_TICKERS,
  SOLANA_VERIFIED_STOCKS,
  STELLAR_MAINNET_CCTP,
  STELLAR_TESTNET,
} from '@parallax/registry';
import { AGENT_VAULT_TOOLS, AGENT_VAULT_TOOL_NAMES, runAgentVaultTool } from '@/lib/agent-vault-mcp';
import { AGENT_VAULT_TESTNET } from '@parallaxtoken/stellar-sdk';

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;
const PROTOCOL_VERSION = '2025-03-26';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers':
    'content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id',
  'access-control-expose-headers': 'mcp-session-id',
  'cache-control': 'no-store',
} as const;

const TOOLS = [
  {
    name: 'list_markets',
    description:
      'List all 9 verified flagship US tokenized stocks supported by Parallax Protocol across Stellar, Base Mainnet (*c), and Solana, plus live contract IDs.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'quote_stock_buy',
    description:
      'Get a live quote for buying a tokenized US stock from Stellar Mainnet (paying in USDC or native XLM) delivered to a Base, Solana, BNB Chain, or X Layer wallet via Circle CCTP V2. Delivery passes through a Parallax settler wallet (see SECURITY.md).',
    inputSchema: {
      type: 'object',
      properties: {
        ticker: { type: 'string', enum: [...FLAGSHIP_STOCK_TICKERS], description: 'Stock ticker (e.g. NVDA, AAPL, TSLA)' },
        amount: { type: 'number', description: 'Amount to pay in payAsset (e.g. 5 USDC or 25 XLM)' },
        payAsset: { type: 'string', enum: ['USDC', 'XLM'], default: 'USDC' },
      },
      required: ['ticker', 'amount'],
    },
  },
  {
    name: 'quote_stock_sell',
    description:
      'Get a live reverse off-ramp quote for burning/selling a tokenized stock on Base Mainnet (*c) or Solana back to native Stellar USDC or XLM via KyberSwap/Jupiter + Circle CCTP V2 + Stellar SDEX.',
    inputSchema: {
      type: 'object',
      properties: {
        ticker: { type: 'string', enum: [...FLAGSHIP_STOCK_TICKERS] },
        shares: { type: 'number', description: 'Number of tokenized stock shares to sell (e.g. 0.05)' },
        sourceChain: { type: 'string', enum: ['base', 'solana'], default: 'base' },
        stellarRecipient: { type: 'string', description: 'Optional Stellar G... destination public key' },
      },
      required: ['ticker', 'shares'],
    },
  },
  {
    name: 'check_oracle_guard',
    description:
      'Query Parallax’s 3-source Multi-Oracle Median Price Guard (Jupiter Solana + KyberSwap Base + Independent Yahoo/Nasdaq) mirroring on-chain Protocol 30 ParallaxOracle::guarded_median_price (250 bps circuit breaker).',
    inputSchema: {
      type: 'object',
      properties: {
        ticker: { type: 'string', enum: [...FLAGSHIP_STOCK_TICKERS] },
      },
      required: ['ticker'],
    },
  },
  {
    name: 'plan_agent_batch',
    description:
      'Parse a natural-language multi-account payout instruction (up to 5 CCTP / 10 Stellar recipients) and validate it against ParallaxAgentPolicy caps and allowlists.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Plain-English multi-recipient transfer instruction, e.g. "Send 5 USDC of NVDA to 0x7BA4... and 10 XLM to G..."',
        },
        maxPerTxUsdc: { type: 'number', default: 25 },
        dailyCapUsdc: { type: 'number', default: 100 },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'track_transfer',
    description:
      'Track a Stellar Mainnet CCTP V2 cross-chain stock burn (including archival burns via Horizon fallback) and its Circle Iris attestation & destination mint status.',
    inputSchema: {
      type: 'object',
      properties: {
        txHash: { type: 'string', description: '64-character hex Stellar transaction hash' },
      },
      required: ['txHash'],
    },
  },
  ...AGENT_VAULT_TOOLS,
] as const;

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function getBaseOrigin(req: Request): string {
  try {
    const u = new URL(req.url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return 'https://web-mu-rosy-80.vercel.app';
  }
}

async function runTool(origin: string, name: string, args: Record<string, unknown>) {
  if (AGENT_VAULT_TOOL_NAMES.has(name)) {
    return runAgentVaultTool(name, args);
  }
  if (name === 'list_markets') {
    return {
      protocol: 'Parallax Protocol (Stellar Protocol 30 "Bell")',
      appUrl: origin,
      tickers: FLAGSHIP_STOCK_TICKERS.map((t) => ({
        ticker: t,
        baseToken: BASE_VERIFIED_STOCKS[t],
        solanaToken: SOLANA_VERIFIED_STOCKS[t],
        tradeUrl: `${origin}/app/t/${t}`,
      })),
      contracts: {
        stellarMainnetCctpEntry: 'CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3',
        stellarMainnetCircleMessageTransmitter: STELLAR_MAINNET_CCTP.messageTransmitter,
        baseMainnetCctpReceiver: '0x341C73CbD8703F57394c62882F490265392d55eF',
        testnetP30Oracle: STELLAR_TESTNET.parallaxP30OracleContractId,
        testnetP30DepositRouter: STELLAR_TESTNET.parallaxDepositRouterContractId,
        testnetAgentVault: AGENT_VAULT_TESTNET,
        testnetP30AgentPolicy: STELLAR_TESTNET.parallaxAgentPolicyContractId,
        testnetP30Router: STELLAR_TESTNET.parallaxRouterContractId,
      },
    };
  }

  if (name === 'quote_stock_buy') {
    const ticker = String(args.ticker ?? 'NVDA').toUpperCase();
    const amount = Number(args.amount ?? 5);
    const payAsset = String(args.payAsset ?? 'USDC').toUpperCase();
    const res = await fetch(
      `${origin}/api/cctp/quote?ticker=${encodeURIComponent(ticker)}&amount=${encodeURIComponent(String(amount))}&payAsset=${encodeURIComponent(payAsset)}`,
      { cache: 'no-store' }
    );
    const data = await res.json();
    return { ...data, executeUrl: `${origin}/app/t/${ticker}` };
  }

  if (name === 'quote_stock_sell') {
    const ticker = String(args.ticker ?? 'NVDA').toUpperCase();
    const shares = Number(args.shares ?? 0.05);
    const sourceChain = String(args.sourceChain ?? 'base').toLowerCase();
    const recipient = args.stellarRecipient ? `&stellarRecipient=${encodeURIComponent(String(args.stellarRecipient))}` : '';
    const res = await fetch(
      `${origin}/api/cctp/reverse-quote?ticker=${encodeURIComponent(ticker)}&shares=${encodeURIComponent(String(shares))}&sourceChain=${encodeURIComponent(sourceChain)}${recipient}`,
      { cache: 'no-store' }
    );
    const data = await res.json();
    return { ...data, executeUrl: `${origin}/app/t/${ticker}` };
  }

  if (name === 'check_oracle_guard') {
    const ticker = String(args.ticker ?? 'NVDA').toUpperCase();
    const res = await fetch(`${origin}/api/oracle/guard?ticker=${encodeURIComponent(ticker)}`, {
      cache: 'no-store',
    });
    return await res.json();
  }

  if (name === 'plan_agent_batch') {
    const res = await fetch(`${origin}/api/agent/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: String(args.prompt ?? ''),
        policy: {
          maxPerTxUsdc: Number(args.maxPerTxUsdc ?? 25),
          dailyCapUsdc: Number(args.dailyCapUsdc ?? 100),
        },
      }),
    });
    return await res.json();
  }

  if (name === 'track_transfer') {
    const txHash = String(args.txHash ?? '').trim();
    const res = await fetch(`${origin}/api/cctp/status?txHash=${encodeURIComponent(txHash)}`, {
      cache: 'no-store',
    });
    return await res.json();
  }

  throw new Error(`Unknown MCP tool "${name}".`);
}

async function handleRpc(origin: string, msg: JsonRpcRequest) {
  const id = msg.id ?? null;
  if (msg.method === 'notifications/initialized') return null;

  if (msg.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: {
          name: 'parallax-protocol-mcp',
          version: '0.4.0',
        },
        instructions:
          'Stateless, read-only Parallax Protocol MCP server: tokenized US stock quotes (buy and sell), multi-oracle price checks, transfer tracking, and the Parallax Agent (Stellar Testnet): read an owner\'s rules, dry-run an order, and build an unsigned order for the agent to sign. Holds no keys and never signs.',
      },
    };
  }

  if (msg.method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (msg.method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  }

  if (msg.method === 'tools/call') {
    const params = msg.params ?? {};
    const toolName = String(params.name ?? '');
    const toolArgs = (params.arguments ?? {}) as Record<string, unknown>;
    try {
      const output = await runTool(origin, toolName, toolArgs);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
          structuredContent: output,
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: err instanceof Error ? err.message : 'Tool execution failed.' }],
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${String(msg.method)}` },
  };
}

/**
 * Stateless Streamable HTTP MCP Server for AI Agents (`POST /mcp`).
 * Read-only quotes, oracle guard checks, transfer tracking and Parallax Agent tools
 * (rules, dry runs, unsigned orders). Never holds keys or signs transactions.
 */
export async function POST(request: Request): Promise<Response> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) {
    return new Response('Request too large', { status: 413, headers: CORS });
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return new Response('Request too large', { status: 413, headers: CORS });
  }

  let parsed: JsonRpcRequest | JsonRpcRequest[];
  try {
    parsed = JSON.parse(raw) as JsonRpcRequest | JsonRpcRequest[];
  } catch {
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
      { status: 400, headers: CORS }
    );
  }

  const origin = getBaseOrigin(request);
  if (Array.isArray(parsed)) {
    const replies = (await Promise.all(parsed.map((m) => handleRpc(origin, m)))).filter(Boolean);
    return replies.length > 0
      ? Response.json(replies, { status: 200, headers: CORS })
      : new Response(null, { status: 202, headers: CORS });
  }

  const reply = await handleRpc(origin, parsed);
  return reply
    ? Response.json(reply, { status: 200, headers: CORS })
    : new Response(null, { status: 202, headers: CORS });
}

export function GET(): Response {
  return new Response(
    'Parallax Protocol MCP Server (Streamable HTTP). Send JSON-RPC 2.0 POST requests here, or read /llms.txt and /api/openapi.json.',
    { status: 405, headers: { ...CORS, allow: 'POST, OPTIONS' } }
  );
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS });
}
