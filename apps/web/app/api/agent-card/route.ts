import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** A2A agent card for Parallax Protocol (Stellar Protocol 30 + Base/Solana Stock & Stablecoin Rails). */
export async function GET(req: Request) {
  const origin = process.env.PUBLIC_WEB_ORIGIN ?? new URL(req.url).origin;
  return NextResponse.json({
    name: 'Parallax Protocol',
    description:
      'Tokenized US stocks & native USDC stablecoin bridge across Stellar (Protocol 30), Base Mainnet, Solana, and BNB Chain over Circle CCTP V2. Stock delivery passes through a Parallax settler wallet (see SECURITY.md).',
    url: `${origin}/mcp`,
    version: '0.5.0',
    provider: { organization: 'Parallax Protocol' },
    capabilities: { streaming: false, pushNotifications: false },
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: [
      { id: 'list_markets', name: 'List Markets', description: 'List all 9 verified US stock & USDC stablecoin markets across Stellar, Base, Solana, and BSC.' },
      { id: 'quote_stock_buy', name: 'Quote Buy', description: 'Live cross-chain buy quote from Stellar USDC or XLM to Base, Solana, or BSC.' },
      { id: 'quote_stock_sell', name: 'Quote Reverse Sell / USDC Bridge', description: 'Live reverse Base/Solana stock or USDC stablecoin quote back to Stellar USDC or XLM.' },
      { id: 'check_oracle_guard', name: 'Multi-Oracle Guard', description: '3-source live median price guard with 250 bps circuit breaker.' },
      { id: 'plan_agent_batch', name: 'Agent Multi-Account Batch', description: 'Parse natural-language multi-recipient payouts and enforce per-tx & daily caps.' },
      { id: 'track_transfer', name: 'Track Transfer', description: 'Track live Stellar CCTP V2 burn and Circle Iris attestation state.' },
      { id: 'get_mandate', name: 'Agent Rules', description: "Read the rules an owner gave an agent on the Parallax Agent Vault, and what it may still spend (Stellar Testnet)." },
      { id: 'list_agent_orders', name: 'Agent Orders', description: "An owner's orders waiting for approval and auto-invest plans (Stellar Testnet)." },
      { id: 'simulate_agent_order', name: 'Dry-Run Agent Order', description: "Would this order execute, wait for approval, or be refused, and why (Stellar Testnet)." },
      { id: 'build_agent_order', name: 'Build Agent Order', description: "Unsigned order with Circle's live forwarding fee, for the agent to sign with its own key (Stellar Testnet)." },
    ],
    identity: null,
    discovery: {
      llms: `${origin}/llms.txt`,
      openapi: `${origin}/api/openapi.json`,
      orbit: `${origin}/app/orbit`,
    },
  });
}
