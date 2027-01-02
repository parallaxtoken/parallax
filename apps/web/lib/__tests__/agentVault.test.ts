import test from 'node:test';
import assert from 'node:assert/strict';
import { foldOwnerHistory, planOwners, type VaultEvent } from '../server/agentVault/events';
import { orderReceipt } from '../server/agentVault/vault';
import { verifyInstitutionalReceipt } from '../server/custody/receipt';

const OWNER = 'GAUE4N72VRMLJQ6Q2UVM3WO3NG7RUUIJQP66BHGTERQG2M6W2OZAYANK';
const OTHER = 'GBJ2MKWKWAJHFINAKUBH2NMV4YAM4KOIC2ZF7U22DDSEXQYRIA2X5AVQ';
const AGENT = 'GDRDVM5UVXUY4YFUHE66RAQNTUHEEG2F5DWV2Z2MKPZASFKBTS2RGO3X';

let ledger = 100;
const ev = (name: string, topics: unknown[], value: Record<string, unknown> = {}): VaultEvent => {
  ledger += 1;
  return { name, topics, value, ledger, ledgerClosedAt: `2027-01-02T00:00:${String(ledger % 60).padStart(2, '0')}Z`, txHash: `tx${ledger}` };
};

const events: VaultEvent[] = [
  ev('mandate_granted', [OWNER, AGENT], { max_order_usdc: 100_000_000n }),
  ev('order_executed', [2n, OWNER], { source: ['Agent', AGENT], ticker: 'NVDA', spent_usdc: 50_000_000n, min_shares_wad: 1n, transfer_id: new Uint8Array(32).fill(7) }),
  ev('order_pending', [3n, OWNER], { agent: AGENT, ticker: 'NVDA', amount_usdc: 90_000_000n, expires_at: 99n }),
  ev('order_executed', [3n, OWNER], { source: ['Agent', AGENT], ticker: 'NVDA', spent_usdc: 90_000_000n, min_shares_wad: 1n, transfer_id: new Uint8Array(32) }),
  ev('order_pending', [4n, OWNER], { agent: AGENT, ticker: 'AAPL', amount_usdc: 95_000_000n, expires_at: 99n }),
  ev('pending_rejected', [4n, OWNER]),
  ev('plan_created', [1n, OWNER], { ticker: 'NVDA' }),
  ev('order_executed', [5n, OWNER], { source: ['Plan', 1n], ticker: 'NVDA', spent_usdc: 40_000_000n, min_shares_wad: 1n, transfer_id: new Uint8Array(32) }),
  ev('mandate_granted', [OTHER, AGENT], {}),
  ev('plan_created', [9n, OTHER], { ticker: 'AAPL' }),
  ev('mandate_revoked', [OWNER, AGENT]),
];

test('folds only the owner\'s own events, newest order first', () => {
  const h = foldOwnerHistory(events, OWNER);
  assert.deepEqual(h.orders.map((o) => o.orderId), ['5', '3', '2']);
  assert.deepEqual(h.orders[0]!.source, { kind: 'plan', planId: '1' });
  assert.deepEqual(h.orders[2]!.source, { kind: 'agent', agent: AGENT });
  assert.equal(h.orders[2]!.spentStroops, '50000000');
  assert.equal(h.orders[2]!.transferId, '07'.repeat(32));
  assert.deepEqual(h.planIds, ['1']);
});

test('tracks approvals, rejections and revocations', () => {
  const h = foldOwnerHistory(events, OWNER);
  const byId = Object.fromEntries(h.pending.map((p) => [p.orderId, p.outcome]));
  assert.deepEqual(byId, { '3': 'approved', '4': 'rejected' });
  assert.equal(h.agents.length, 1);
  assert.equal(h.agents[0]!.revoked, true);
  assert.equal(h.agents[0]!.grantTx, 'tx101');
});

test('an unknown owner has an empty history; the keeper sees every plan owner', () => {
  const h = foldOwnerHistory(events, 'GCNOBODY');
  assert.equal(h.orders.length + h.agents.length + h.pending.length + h.planIds.length, 0);
  assert.deepEqual(planOwners(events), [OWNER, OTHER]);
});

test('an order becomes a verifiable receipt with its delivery', () => {
  const [o] = foldOwnerHistory(events, OWNER).orders.slice(-1);
  const r = orderReceipt(o!, {
    status: 'COMPLETE',
    destinationDomain: 6,
    destinationTxHash: '0x274e5b664c25f4159286b185cbe6029205e6a5989f67bb1c593e93a3c38e06b9',
    mintRecipient: '0x7ba41dd2041ac7eb115bbaf48184c8d35a06f4b1',
  });
  assert.equal(r.spentUsdc, '5');
  assert.equal(r.destination, 'Base Sepolia');
  assert.match(r.destinationExplorer ?? '', /^https:\/\/sepolia\.basescan\.org\/tx\/0x274e/);
  assert.equal(r.receipt.source, 'agent_vault');
  assert.equal(r.receipt.complianceStatus, 'DEFERRED_NO_KYC');
  assert.equal(r.receipt.reconciliationStatus, 'MATCHED');
  assert.ok(verifyInstitutionalReceipt(r.receipt));
  assert.equal(verifyInstitutionalReceipt({ ...r.receipt, spentAmount: '6' }), false);

  const pending = orderReceipt(o!, { status: 'PENDING', destinationDomain: null, destinationTxHash: null, mintRecipient: null });
  assert.equal(pending.destinationExplorer, null);
  assert.equal(pending.receipt.reconciliationStatus, 'PENDING_SETTLEMENT');
});
