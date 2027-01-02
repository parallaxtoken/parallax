/**
 * MCP tools for the Parallax Agent (`ParallaxAgentVault`, Stellar Testnet).
 *
 * Read-only: these tools read the owner's rules, dry-run orders and return unsigned
 * transactions. They hold no keys and never sign or submit. The agent signs the
 * transaction from `build_agent_order` with its own key.
 */
import {
  AGENT_VAULT_TESTNET,
  ParallaxAgentVaultClient,
  STELLAR_TESTNET_PASSPHRASE,
  fetchCircleForwardFee,
} from '@parallaxtoken/stellar-sdk';

const STELLAR_ADDRESS = /^G[A-Z2-7]{55}$/;
const TICKER = /^[A-Z]{1,9}$/;

function vault() {
  return new ParallaxAgentVaultClient({
    contractId: AGENT_VAULT_TESTNET,
    networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
  });
}

function account(value: unknown, field: string): string {
  const s = String(value ?? '').trim();
  if (!STELLAR_ADDRESS.test(s)) throw new Error(`${field} must be a Stellar G... address`);
  return s;
}

function usdcToStroops(value: unknown): bigint {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) throw new Error('amountUsdc must be a positive number');
  return BigInt(Math.round(n * 1e7));
}

const fmt = (stroops: unknown) => (Number(stroops ?? 0) / 1e7).toFixed(2);

/** JSON-safe copy: bigint -> string. */
function plain<T>(v: T): unknown {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)));
}

export const AGENT_VAULT_TOOLS = [
  {
    name: 'get_mandate',
    description:
      "Read the rules an owner gave an AI agent on the Parallax Agent Vault (Stellar Testnet): largest order, daily cap, orders per day, allowed stocks and highest price per share, approval threshold, fee limits, delivery wallet, expiry, and what is left today. Also returns how much USDC the agent may still spend from the owner's own wallet.",
    inputSchema: {
      type: 'object',
      properties: {
        owner: { type: 'string', description: "Owner's Stellar G... address" },
        agent: { type: 'string', description: "Agent's Stellar G... address" },
      },
      required: ['owner', 'agent'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_agent_orders',
    description:
      "List an owner's orders waiting for approval and their auto-invest plans on the Parallax Agent Vault (Stellar Testnet), with the USDC the vault may still spend from the owner's wallet.",
    inputSchema: {
      type: 'object',
      properties: { owner: { type: 'string', description: "Owner's Stellar G... address" } },
      required: ['owner'],
      additionalProperties: false,
    },
  },
  {
    name: 'simulate_agent_order',
    description:
      "Dry-run an agent's stock buy on the Parallax Agent Vault (Stellar Testnet) with Circle's current forwarding fee. Says whether it would execute now, wait for the owner's approval, or be refused and why (e.g. OrderCapExceeded, TickerNotAllowed, AllowanceTooLow). Nothing is signed or sent.",
    inputSchema: {
      type: 'object',
      properties: {
        owner: { type: 'string', description: "Owner's Stellar G... address" },
        agent: { type: 'string', description: "Agent's Stellar G... address" },
        ticker: { type: 'string', description: 'Stock ticker allowed by the mandate, e.g. NVDA' },
        amountUsdc: { type: 'number', description: 'USDC to spend, e.g. 5' },
      },
      required: ['owner', 'agent', 'ticker', 'amountUsdc'],
      additionalProperties: false,
    },
  },
  {
    name: 'build_agent_order',
    description:
      "Build an unsigned Stellar Testnet transaction for the agent's stock buy on the Parallax Agent Vault, with Circle's current forwarding fee filled in. The agent signs it with its own key and submits it. The USDC comes from the owner's own wallet, within the owner's limit.",
    inputSchema: {
      type: 'object',
      properties: {
        owner: { type: 'string', description: "Owner's Stellar G... address" },
        agent: { type: 'string', description: "Agent's Stellar G... address (the transaction source and signer)" },
        ticker: { type: 'string', description: 'Stock ticker allowed by the mandate, e.g. NVDA' },
        amountUsdc: { type: 'number', description: 'USDC to spend, e.g. 5' },
      },
      required: ['owner', 'agent', 'ticker', 'amountUsdc'],
      additionalProperties: false,
    },
  },
] as const;

export const AGENT_VAULT_TOOL_NAMES = new Set<string>(AGENT_VAULT_TOOLS.map((t) => t.name));

async function orderParams(args: Record<string, unknown>) {
  const owner = account(args.owner, 'owner');
  const agent = account(args.agent, 'agent');
  const ticker = String(args.ticker ?? '').trim().toUpperCase();
  if (!TICKER.test(ticker)) throw new Error('ticker must be a stock ticker such as NVDA');
  const amountUsdc = usdcToStroops(args.amountUsdc);
  const v = vault();
  const mandate = (await v.getMandate(owner, agent)) as { terms?: { route?: { destination_domain?: number } } } | null;
  if (!mandate) throw new Error('No mandate: the owner has not given this agent any rules.');
  const domain = Number(mandate.terms?.route?.destination_domain ?? 6);
  const forwardFee = await fetchCircleForwardFee(domain, { sandbox: true });
  return {
    v,
    forwardFee,
    op: v.buildExecuteAgentBuyOp({ owner, agent, ticker, amountUsdc, minSharesWad: 0n, forwardFee }),
    summary: { owner, agent, ticker, amountUsdc: fmt(amountUsdc), circleForwardFeeUsdc: (Number(forwardFee) / 1e7).toFixed(6) },
  };
}

export async function runAgentVaultTool(name: string, args: Record<string, unknown>) {
  const v = vault();
  const meta = { network: 'stellar-testnet', vault: AGENT_VAULT_TESTNET };

  if (name === 'get_mandate') {
    const owner = account(args.owner, 'owner');
    const agent = account(args.agent, 'agent');
    const [mandate, spendable] = await Promise.all([v.getMandate(owner, agent), v.spendable(owner)]);
    return plain({ ...meta, owner, agent, spendableUsdc: fmt(spendable), mandate });
  }

  if (name === 'list_agent_orders') {
    const owner = account(args.owner, 'owner');
    const [pending, planIds, spendable] = await Promise.all([v.pending(owner), v.plans(owner), v.spendable(owner)]);
    const plans = await Promise.all(planIds.map((id) => v.getPlan(owner, BigInt(id))));
    return plain({ ...meta, owner, spendableUsdc: fmt(spendable), pending, plans });
  }

  if (name === 'simulate_agent_order') {
    const p = await orderParams(args);
    const sim = await p.v.simulate<unknown>(p.op);
    if (!sim.ok) return plain({ ...meta, ...p.summary, outcome: 'refused', reason: sim.error });
    const [kind, detail] = Array.isArray(sim.result) ? sim.result : ['Executed', sim.result];
    return plain({
      ...meta,
      ...p.summary,
      outcome: kind === 'Pending' ? 'waits_for_owner_approval' : 'executes_now',
      detail,
    });
  }

  if (name === 'build_agent_order') {
    const p = await orderParams(args);
    const sim = await p.v.simulate<unknown>(p.op);
    if (!sim.ok) return plain({ ...meta, ...p.summary, outcome: 'refused', reason: sim.error });
    const unsignedXdr = await p.v.prepare(String(p.summary.agent), p.op);
    return plain({
      ...meta,
      ...p.summary,
      networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
      unsignedXdr,
      next: 'Sign with the agent key and submit to Stellar Testnet (e.g. `stellar tx sign` then `stellar tx send`).',
    });
  }

  throw new Error(`Unknown agent tool "${name}".`);
}
