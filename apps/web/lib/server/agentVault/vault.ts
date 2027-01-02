/**
 * Reads and unsigned transactions for the Agent page (`/app/agent`).
 *
 * Stellar Testnet only: `ParallaxAgentVault` is not on Mainnet. Nothing here holds a key,
 * signs or submits. The owner signs every transaction in their own wallet.
 */

import {
  AGENT_VAULT_TESTNET,
  CIRCLE_USDC_SAC_TESTNET,
  DEFAULT_SOROBAN_TESTNET_RPC,
  ParallaxAgentVaultClient,
  RouteMode,
  STELLAR_TESTNET_PASSPHRASE,
  evmRecipient32,
  fetchCircleForwardFee,
  type Stroops,
} from '@parallaxtoken/stellar-sdk';
import { rpc, scValToNative, type xdr } from '@stellar/stellar-sdk';
import { buildInstitutionalReceipt, type InstitutionalOrderReceipt } from '../custody/receipt';
import { foldOwnerHistory, type OrderSeen, type VaultEvent } from './events';

export const AGENT_NETWORK = {
  network: 'stellar-testnet',
  vault: AGENT_VAULT_TESTNET,
  usdc: CIRCLE_USDC_SAC_TESTNET,
  rpcUrl: DEFAULT_SOROBAN_TESTNET_RPC,
  networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
  explorerTx: 'https://stellar.expert/explorer/testnet/tx/',
} as const;

/** CCTP domains the Testnet vault's purchase contract delivers to, with their explorers. */
const DESTINATIONS: Record<number, { name: string; explorerTx: string }> = {
  6: { name: 'Base Sepolia', explorerTx: 'https://sepolia.basescan.org/tx/' },
  3: { name: 'Arbitrum Sepolia', explorerTx: 'https://sepolia.arbiscan.io/tx/' },
  5: { name: 'Solana Devnet', explorerTx: 'https://explorer.solana.com/tx/' },
};

export const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;
export const TICKER = /^[A-Z]{1,9}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function vaultClient(): ParallaxAgentVaultClient {
  return new ParallaxAgentVaultClient({
    contractId: AGENT_VAULT_TESTNET,
    rpcUrl: AGENT_NETWORK.rpcUrl,
    networkPassphrase: AGENT_NETWORK.networkPassphrase,
  });
}

/** JSON-safe copy: bigint -> string, bytes -> hex. */
export function plain<T>(v: T): unknown {
  return JSON.parse(
    JSON.stringify(v, (_k, x) => {
      if (typeof x === 'bigint') return x.toString();
      if (x instanceof Uint8Array) return Buffer.from(x).toString('hex');
      if (x && typeof x === 'object' && (x as { type?: unknown }).type === 'Buffer' && Array.isArray((x as { data?: unknown }).data)) {
        return Buffer.from((x as { data: number[] }).data).toString('hex');
      }
      return x;
    }),
  );
}

export function toStroops(value: unknown, field: string, max = 1_000_000): Stroops {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > max) throw new Error(`${field} must be a number from 0 to ${max}`);
  return BigInt(Math.round(n * 1e7));
}

export function account(value: unknown, field: string): string {
  const s = String(value ?? '').trim();
  if (!STELLAR_ACCOUNT.test(s)) throw new Error(`${field} must be a Stellar G... address`);
  return s;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/** Every vault event Stellar RPC still keeps (about the last 7 days). */
export async function fetchVaultEvents(server = new rpc.Server(AGENT_NETWORK.rpcUrl)): Promise<VaultEvent[]> {
  const health = await server.getHealth();
  const filters = [{ type: 'contract' as const, contractIds: [AGENT_VAULT_TESTNET] }];
  const out: VaultEvent[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 40; page++) {
    const res = cursor
      ? await server.getEvents({ filters, cursor, limit: 200 })
      : await server.getEvents({ filters, startLedger: health.oldestLedger, limit: 200 });
    for (const e of res.events) {
      const topics = e.topic.map((t: xdr.ScVal) => scValToNative(t));
      const value = scValToNative(e.value);
      out.push({
        name: String(topics[0]),
        topics: topics.slice(1),
        value: value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {},
        ledger: e.ledger,
        ledgerClosedAt: e.ledgerClosedAt,
        txHash: e.txHash,
      });
    }
    // RPC scans a bounded ledger range per call and returns a cursor until it reaches the tip.
    if (!res.cursor || res.cursor === cursor) break;
    cursor = res.cursor;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------

export interface TransferStatus {
  status: 'PENDING' | 'COMPLETE' | 'NOT_FOUND';
  destinationDomain: number | null;
  destinationTxHash: string | null;
  mintRecipient: string | null;
}

/** Circle's view of the cross-chain transfer a Stellar order started (sandbox Iris). */
export async function trackTransfer(stellarTxHash: string): Promise<TransferStatus> {
  try {
    const res = await fetch(
      `https://iris-api-sandbox.circle.com/v2/messages/27?transactionHash=${stellarTxHash}`,
      { signal: AbortSignal.timeout(6000), cache: 'no-store' },
    );
    if (!res.ok) return { status: 'NOT_FOUND', destinationDomain: null, destinationTxHash: null, mintRecipient: null };
    const body = (await res.json()) as { messages?: Array<Record<string, unknown>> };
    const m = body.messages?.[0];
    if (!m) return { status: 'NOT_FOUND', destinationDomain: null, destinationTxHash: null, mintRecipient: null };
    const decoded = (m.decodedMessage ?? {}) as Record<string, unknown>;
    const bodyDecoded = (decoded.decodedMessageBody ?? {}) as Record<string, unknown>;
    const minted = (m.destinationMintTxHash ?? m.forwardTxHash ?? null) as string | null;
    const mintRecipient = typeof bodyDecoded.mintRecipient === 'string' ? bodyDecoded.mintRecipient : null;
    return {
      status: m.status === 'complete' && minted ? 'COMPLETE' : 'PENDING',
      destinationDomain: decoded.destinationDomain !== undefined ? Number(decoded.destinationDomain) : null,
      destinationTxHash: minted,
      mintRecipient: mintRecipient ? `0x${mintRecipient.replace(/^0x/, '').slice(-40)}` : null,
    };
  } catch {
    return { status: 'NOT_FOUND', destinationDomain: null, destinationTxHash: null, mintRecipient: null };
  }
}

export interface AgentOrderView extends OrderSeen {
  spentUsdc: string;
  stellarExplorer: string;
  destination: string | null;
  destinationExplorer: string | null;
  receipt: InstitutionalOrderReceipt;
}

export function orderReceipt(o: OrderSeen, t: TransferStatus): AgentOrderView {
  const spentUsdc = (Number(o.spentStroops) / 1e7).toFixed(7).replace(/0+$/, '').replace(/\.$/, '');
  const dest = t.destinationDomain !== null ? DESTINATIONS[t.destinationDomain] : undefined;
  const receipt = buildInstitutionalReceipt({
    orderId: `agent-vault:${AGENT_VAULT_TESTNET}:${o.orderId}`,
    createdAt: o.at,
    networkMode: 'testnet',
    source: o.source.kind === 'plan' ? 'auto_invest_plan' : 'agent_vault',
    ticker: o.ticker,
    symbol: o.ticker,
    backingModel: 'TESTNET_DEMO',
    jurisdictionScope: 'DEX_PERMISSIONLESS',
    complianceStatus: 'DEFERRED_NO_KYC',
    payAsset: 'USDC',
    spentAmount: spentUsdc,
    minSharesWad: o.minSharesWad,
    stellarTxHash: o.txHash,
    cctpAttestationStatus: t.status === 'COMPLETE' ? 'COMPLETE' : 'PENDING',
    destinationChain: dest?.name ?? (t.destinationDomain !== null ? `CCTP domain ${t.destinationDomain}` : 'unknown'),
    destinationTxHash: t.destinationTxHash,
    deliveryRecipient: t.mintRecipient ?? 'unknown',
  });
  return {
    ...o,
    spentUsdc,
    stellarExplorer: `${AGENT_NETWORK.explorerTx}${o.txHash}`,
    destination: dest?.name ?? null,
    destinationExplorer: dest && t.destinationTxHash ? `${dest.explorerTx}${t.destinationTxHash}` : null,
    receipt,
  };
}

// ---------------------------------------------------------------------------
// Owner overview
// ---------------------------------------------------------------------------

const cache = new Map<string, { at: number; value: unknown }>();
const CACHE_MS = 15_000;
const RECEIPTS_TRACKED = 20;

/**
 * Everything the Agent page shows for one owner. `extraAgents` are agents the owner's
 * browser remembers, so agents granted more than ~7 days ago still appear.
 */
export async function ownerOverview(owner: string, extraAgents: string[] = []): Promise<unknown> {
  const key = `${owner}|${[...extraAgents].sort().join(',')}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const v = vaultClient();
  const [events, spendable, spentToday, limits, paused, pendingNow, planIds] = await Promise.all([
    fetchVaultEvents(v.server),
    v.spendable(owner),
    v.ownerSpentToday(owner),
    v.launchLimits(),
    v.isPaused(),
    v.pending(owner),
    v.plans(owner),
  ]);
  const history = foldOwnerHistory(events, owner);

  const agentSet = new Set<string>([...history.agents.map((a) => a.agent), ...extraAgents]);
  const agents = await Promise.all(
    [...agentSet].map(async (agent) => {
      const seen = history.agents.find((a) => a.agent === agent) ?? null;
      const mandate = await v.getMandate(owner, agent).catch(() => null);
      return { agent, mandate, grantedAt: seen?.grantedAt ?? null, grantTx: seen?.grantTx ?? null };
    }),
  );

  const plans = await Promise.all(planIds.map((id) => v.getPlan(owner, BigInt(id)).catch(() => null)));

  const tracked = history.orders.slice(0, RECEIPTS_TRACKED);
  const statuses = await Promise.all(tracked.map((o) => trackTransfer(o.txHash)));
  const orders = tracked.map((o, i) => orderReceipt(o, statuses[i]!));

  const value = plain({
    ...AGENT_NETWORK,
    owner,
    paused,
    spendableUsdc: spendable,
    ownerSpentTodayUsdc: spentToday,
    launchLimits: limits,
    agents: agents.filter((a) => a.mandate !== null),
    pending: pendingNow,
    plans: plans.filter(Boolean),
    orders,
    ordersNotShown: Math.max(0, history.orders.length - tracked.length),
    pendingHistory: history.pending,
    historyNote:
      'Agents and orders come from the vault\'s events, which Stellar RPC keeps for about 7 days. Rules, plans and pending orders are read from the contract itself.',
    readAt: new Date().toISOString(),
  });
  cache.set(key, { at: Date.now(), value });
  return value;
}

// ---------------------------------------------------------------------------
// Unsigned owner transactions
// ---------------------------------------------------------------------------

export type OwnerAction =
  | 'limit'
  | 'grant'
  | 'revoke'
  | 'approve'
  | 'reject'
  | 'pause_plan'
  | 'resume_plan'
  | 'cancel_plan'
  | 'create_plan';

export const OWNER_ACTIONS: readonly OwnerAction[] = [
  'limit',
  'grant',
  'revoke',
  'approve',
  'reject',
  'pause_plan',
  'resume_plan',
  'cancel_plan',
  'create_plan',
];

const DAY = 86_400;
const ALLOWANCE_LEDGERS = 30 * 17_280; // about 30 days of 5-second ledgers

function id(value: unknown, field: string): bigint {
  const s = String(value ?? '').trim();
  if (!/^\d{1,19}$/.test(s)) throw new Error(`${field} must be a whole number`);
  return BigInt(s);
}

function days(value: unknown, field: string, max: number): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1 || n > max) throw new Error(`${field} must be from 1 to ${max} days`);
  return n;
}

/** Default route: Circle CCTP V2 with forwarding to Base Sepolia, delivered to the owner's EVM wallet. */
function baseSepoliaRoute(deliveryEvm: unknown) {
  const evm = String(deliveryEvm ?? '').trim();
  if (!EVM_ADDRESS.test(evm)) throw new Error('deliveryEvm must be a 0x... EVM address');
  const r32 = evmRecipient32(evm);
  return {
    destinationDomain: 6,
    routeMode: RouteMode.DirectBase,
    mintRecipient32: r32,
    deliveryRecipient32: r32,
    maxForwardFee: 1_000_000n, // 0.10 USDC ceiling; each order passes Circle's current fee
    minFinalityThreshold: 1000,
    maxFeeUsdc: 5_000_000n, // 0.50 USDC highest total fee per order
  };
}

function priceLimits(value: unknown): Record<string, Stroops> {
  if (!value || typeof value !== 'object') throw new Error('priceLimits must map tickers to a highest price in USDC');
  const out: Record<string, Stroops> = {};
  for (const [k, p] of Object.entries(value as Record<string, unknown>)) {
    const t = k.trim().toUpperCase();
    if (!TICKER.test(t)) throw new Error(`"${k}" is not a stock ticker`);
    const stroops = toStroops(p, `highest price for ${t}`);
    if (stroops <= 0n) throw new Error(`highest price for ${t} must be above 0`);
    out[t] = stroops;
  }
  if (Object.keys(out).length === 0) throw new Error('allow at least one stock');
  if (Object.keys(out).length > 10) throw new Error('allow at most 10 stocks');
  return out;
}

/**
 * Builds, simulates and prepares one owner transaction. Returns unsigned XDR for the
 * owner's wallet, or throws with the contract's refusal (e.g. `InvalidParams`).
 */
export async function buildOwnerTx(action: OwnerAction, body: Record<string, unknown>) {
  const owner = account(body.owner, 'owner');
  const v = vaultClient();
  const now = BigInt(Math.floor(Date.now() / 1000));
  let op: xdr.Operation;
  let summary: Record<string, unknown>;

  switch (action) {
    case 'limit': {
      const limit = toStroops(body.amountUsdc, 'amountUsdc');
      const latest = await v.server.getLatestLedger();
      op = v.buildSpendingLimitOp({
        usdcContractId: AGENT_NETWORK.usdc,
        owner,
        limitStroops: limit,
        liveUntilLedger: latest.sequence + ALLOWANCE_LEDGERS,
      });
      summary = { what: limit === 0n ? 'Stop all vault spending' : 'Set the vault spending limit', amountUsdc: Number(limit) / 1e7, validForDays: 30 };
      break;
    }
    case 'grant': {
      const agent = account(body.agent, 'agent');
      const maxOrder = toStroops(body.maxOrderUsdc, 'maxOrderUsdc');
      const dailyCap = toStroops(body.dailyCapUsdc, 'dailyCapUsdc');
      const approvalAbove = toStroops(body.approvalAboveUsdc, 'approvalAboveUsdc');
      const maxOrders = Math.floor(Number(body.maxOrdersPerDay));
      if (!Number.isFinite(maxOrders) || maxOrders < 1 || maxOrders > 50) throw new Error('maxOrdersPerDay must be from 1 to 50');
      const expiresAt = now + BigInt(days(body.expiresInDays, 'expiresInDays', 365) * DAY);
      op = v.buildGrantMandateOp(owner, agent, {
        maxOrderUsdc: maxOrder,
        dailyCapUsdc: dailyCap,
        maxOrdersPerDay: maxOrders,
        approvalAboveUsdc: approvalAbove,
        priceLimits: priceLimits(body.priceLimits),
        route: baseSepoliaRoute(body.deliveryEvm),
        expiresAt,
      });
      summary = { what: 'Give an agent rules', agent, expiresAt: Number(expiresAt) };
      break;
    }
    case 'revoke': {
      const agent = account(body.agent, 'agent');
      op = v.buildRevokeMandateOp(owner, agent);
      summary = { what: 'Revoke an agent', agent };
      break;
    }
    case 'approve': {
      const orderId = id(body.orderId, 'orderId');
      const pending = (await v.pending(owner)) as Array<{ order_id: bigint; agent: string }>;
      const p = pending.find((x) => BigInt(x.order_id) === orderId);
      if (!p) throw new Error('That order is no longer waiting for approval.');
      const mandate = (await v.getMandate(owner, p.agent)) as { terms?: { route?: { destination_domain?: number } } } | null;
      const domain = Number(mandate?.terms?.route?.destination_domain ?? 6);
      const fee = await fetchCircleForwardFee(domain, { sandbox: true });
      op = v.buildApprovePendingOp(owner, orderId, fee);
      summary = { what: 'Approve a waiting order', orderId: orderId.toString(), circleForwardFeeUsdc: Number(fee) / 1e7 };
      break;
    }
    case 'reject': {
      const orderId = id(body.orderId, 'orderId');
      op = v.buildRejectPendingOp(owner, orderId);
      summary = { what: 'Reject a waiting order', orderId: orderId.toString() };
      break;
    }
    case 'pause_plan':
    case 'resume_plan': {
      const planId = id(body.planId, 'planId');
      op = v.buildPausePlanOp(owner, planId, action === 'pause_plan');
      summary = { what: action === 'pause_plan' ? 'Pause a plan' : 'Resume a plan', planId: planId.toString() };
      break;
    }
    case 'cancel_plan': {
      const planId = id(body.planId, 'planId');
      op = v.buildCancelPlanOp(owner, planId);
      summary = { what: 'Cancel a plan', planId: planId.toString() };
      break;
    }
    case 'create_plan': {
      const ticker = String(body.ticker ?? '').trim().toUpperCase();
      if (!TICKER.test(ticker)) throw new Error('ticker must be a stock ticker such as NVDA');
      const amount = toStroops(body.amountUsdc, 'amountUsdc');
      const maxPrice = toStroops(body.maxPriceUsdc, 'maxPriceUsdc');
      const interval = body.interval === 'monthly' ? 30 * DAY : 7 * DAY;
      const firstRunAt = now + 120n;
      const endAt = now + BigInt(days(body.endInDays, 'endInDays', 730) * DAY);
      op = v.buildCreatePlanOp(owner, {
        ticker,
        amountUsdc: amount,
        maxPriceUsdc: maxPrice,
        intervalSecs: BigInt(interval),
        firstRunAt,
        endAt,
        route: baseSepoliaRoute(body.deliveryEvm),
      });
      summary = { what: 'Create an auto-invest plan', ticker, amountUsdc: Number(amount) / 1e7, interval: body.interval === 'monthly' ? 'monthly' : 'weekly', firstRunAt: Number(firstRunAt) };
      break;
    }
    default:
      throw new Error(`Unknown action "${String(action)}"`);
  }

  const sim = await v.simulate(op, owner);
  if (!sim.ok) {
    const err = new Error(`The vault refused this: ${sim.error}`);
    (err as Error & { refused?: boolean }).refused = true;
    throw err;
  }
  const unsignedXdr = await v.prepare(owner, op);
  cache.clear();
  return plain({ ...AGENT_NETWORK, action, summary, unsignedXdr });
}
