/**
 * Folds `ParallaxAgentVault` contract events into one owner's history.
 *
 * Pure: no network. The vault stores no list of an owner's agents or orders, so the
 * Agent page rebuilds them from the events the contract publishes on every change.
 * Stellar RPC keeps events for about 7 days; older history needs the owner's own list.
 */

export interface VaultEvent {
  /** First topic: the event name, e.g. `order_executed`. */
  name: string;
  /** Remaining topics, decoded with `scValToNative`. */
  topics: unknown[];
  /** Event body, decoded with `scValToNative`. */
  value: Record<string, unknown>;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
}

export interface AgentSeen {
  agent: string;
  grantedAt: string | null;
  grantTx: string | null;
  revoked: boolean;
  revokedTx: string | null;
}

export type OrderSourceRef = { kind: 'agent'; agent: string } | { kind: 'plan'; planId: string };

export interface OrderSeen {
  orderId: string;
  txHash: string;
  ledger: number;
  at: string;
  source: OrderSourceRef;
  ticker: string;
  /** USDC (7 decimals) that left the owner's wallet: fee + amount burned. */
  spentStroops: string;
  minSharesWad: string;
  transferId: string;
}

export interface PendingSeen {
  orderId: string;
  agent: string;
  ticker: string;
  amountStroops: string;
  expiresAt: string;
  txHash: string;
  at: string;
  outcome: 'waiting' | 'approved' | 'rejected';
}

export interface OwnerHistory {
  agents: AgentSeen[];
  orders: OrderSeen[];
  pending: PendingSeen[];
  planIds: string[];
}

const str = (v: unknown): string => (typeof v === 'bigint' ? v.toString() : String(v ?? ''));

function hex(v: unknown): string {
  if (v instanceof Uint8Array) return Buffer.from(v).toString('hex');
  if (typeof v === 'string') return v;
  return '';
}

function sourceOf(v: unknown): OrderSourceRef | null {
  if (!Array.isArray(v) || v.length < 2) return null;
  const [kind, arg] = v as [unknown, unknown];
  if (kind === 'Agent') return { kind: 'agent', agent: str(arg) };
  if (kind === 'Plan') return { kind: 'plan', planId: str(arg) };
  return null;
}

/** Owner topic position per event: [owner, agent] for mandates, [id, owner] for the rest. */
function ownerOf(e: VaultEvent): string | null {
  switch (e.name) {
    case 'mandate_granted':
    case 'mandate_revoked':
      return str(e.topics[0]);
    case 'order_executed':
    case 'order_pending':
    case 'pending_rejected':
    case 'plan_created':
    case 'plan_changed':
      return str(e.topics[1]);
    default:
      return null;
  }
}

/** Owners that created a plan, oldest first: the keeper's list of accounts to check. */
export function planOwners(events: VaultEvent[]): string[] {
  const out = new Set<string>();
  for (const e of events) if (e.name === 'plan_created') out.add(str(e.topics[1]));
  return [...out];
}

export function foldOwnerHistory(events: VaultEvent[], owner: string): OwnerHistory {
  const agents = new Map<string, AgentSeen>();
  const orders: OrderSeen[] = [];
  const pending = new Map<string, PendingSeen>();
  const planIds = new Set<string>();

  const sorted = [...events].sort((a, b) => a.ledger - b.ledger);
  for (const e of sorted) {
    if (ownerOf(e) !== owner) continue;
    switch (e.name) {
      case 'mandate_granted': {
        const agent = str(e.topics[1]);
        agents.set(agent, { agent, grantedAt: e.ledgerClosedAt, grantTx: e.txHash, revoked: false, revokedTx: null });
        break;
      }
      case 'mandate_revoked': {
        const agent = str(e.topics[1]);
        const prev = agents.get(agent);
        agents.set(agent, {
          agent,
          grantedAt: prev?.grantedAt ?? null,
          grantTx: prev?.grantTx ?? null,
          revoked: true,
          revokedTx: e.txHash,
        });
        break;
      }
      case 'order_executed': {
        const source = sourceOf(e.value.source);
        if (!source) break;
        const orderId = str(e.topics[0]);
        orders.push({
          orderId,
          txHash: e.txHash,
          ledger: e.ledger,
          at: e.ledgerClosedAt,
          source,
          ticker: str(e.value.ticker),
          spentStroops: str(e.value.spent_usdc),
          minSharesWad: str(e.value.min_shares_wad),
          transferId: hex(e.value.transfer_id),
        });
        const p = pending.get(orderId);
        if (p) p.outcome = 'approved';
        break;
      }
      case 'order_pending': {
        const orderId = str(e.topics[0]);
        pending.set(orderId, {
          orderId,
          agent: str(e.value.agent),
          ticker: str(e.value.ticker),
          amountStroops: str(e.value.amount_usdc),
          expiresAt: str(e.value.expires_at),
          txHash: e.txHash,
          at: e.ledgerClosedAt,
          outcome: 'waiting',
        });
        break;
      }
      case 'pending_rejected': {
        const p = pending.get(str(e.topics[0]));
        if (p) p.outcome = 'rejected';
        break;
      }
      case 'plan_created':
        planIds.add(str(e.topics[0]));
        break;
      default:
        break;
    }
  }

  return {
    agents: [...agents.values()],
    orders: orders.reverse(),
    pending: [...pending.values()].reverse(),
    planIds: [...planIds],
  };
}
