import assert from 'node:assert/strict';
import test from 'node:test';
import { GAS_TOP_UP_MICRO, MIN_GAS_WEI, gasTopUpMicro, payGasTopUp, type GasTopUpSteps } from '../server/gasTopUp';

type Row = { status: string; coin: string; hash: string; rawTx?: string; updatedAtMs: number };

/** An order log and a chain in memory, with the same claim rules as convex/transfers.ts. */
function world(row: Row | null, chain: { eth?: boolean; outcome?: (tx: string) => 'success' | 'reverted' | null } = {}) {
  const state = { row, sent: [] as string[], signed: 0 };
  const steps: GasTopUpSteps<string> = {
    read: async () => state.row && { ...state.row },
    claim: async () => {
      const r = state.row!;
      if (r.status === 'SETTLED' || (r.status === 'SETTLING' && (r.hash || Date.now() - r.updatedAtMs < 90_000))) {
        return { acquired: false, hash: r.hash, rawTx: r.rawTx };
      }
      state.row = { ...r, status: 'SETTLING', hash: '', rawTx: undefined, updatedAtMs: Date.now() };
      return { acquired: true };
    },
    ethTransfer: async () => (chain.eth === false ? null : 'eth'),
    usdcTransfer: () => 'usdc',
    sign: async (tx) => ({ hash: `0x${tx}${++state.signed}`, rawTx: tx }),
    store: async (r) => ((state.row = { ...state.row!, ...r, updatedAtMs: Date.now() }), true),
    broadcast: async (raw) => void state.sent.push(raw),
    receipt: async (hash) => (chain.outcome ?? (() => 'success'))(hash),
  };
  return { state, steps };
}
const reserved = (): Row => ({ status: 'RESERVED', coin: 'ETH', hash: '', updatedAtMs: Date.now() });

test('only a wallet without enough ETH is topped up, and never a tiny order', () => {
  assert.equal(gasTopUpMicro(5_000_000n, 0n), GAS_TOP_UP_MICRO);
  assert.equal(gasTopUpMicro(5_000_000n, null), GAS_TOP_UP_MICRO);
  assert.equal(gasTopUpMicro(5_000_000n, MIN_GAS_WEI), 0n);
  assert.equal(gasTopUpMicro(1_100_000n, 0n), 0n);
});

test('an order without a reservation pays nothing', async () => {
  const { state, steps } = world(null);
  assert.equal(await payGasTopUp(steps), 'none');
  assert.deepEqual(state.sent, []);
});

test('a reserved top-up is paid once, however often it is asked for', async () => {
  const { state, steps } = world(reserved());
  assert.equal(await payGasTopUp(steps), 'ETH');
  assert.equal(await payGasTopUp(steps), 'ETH');
  assert.deepEqual(state.sent, ['eth']);
});

test('two calls at the same moment send one transfer', async () => {
  const { state, steps } = world(reserved());
  const results = await Promise.all([payGasTopUp(steps), payGasTopUp(steps)]);
  assert.ok(results.includes('ETH'));
  assert.equal(state.signed, 1);
});

test('an unconfirmed transfer is resent as it is, never signed again', async () => {
  let outcome: 'success' | null = null;
  const { state, steps } = world(reserved(), { outcome: () => outcome });
  assert.equal(await payGasTopUp(steps), 'pending');
  assert.equal(await payGasTopUp(steps), 'pending');
  outcome = 'success';
  assert.equal(await payGasTopUp(steps), 'ETH');
  assert.equal(state.signed, 1);
});

test('without an ETH route, or after a failed one, the buyer gets USDC', async () => {
  const noRoute = world(reserved(), { eth: false });
  assert.equal(await payGasTopUp(noRoute.steps), 'USDC');
  const reverted = world(reserved(), { outcome: (h) => (h.startsWith('0xeth') ? 'reverted' : 'success') });
  assert.equal(await payGasTopUp(reverted.steps), 'pending');
  assert.equal(await payGasTopUp(reverted.steps), 'USDC');
  assert.deepEqual(reverted.state.sent, ['eth', 'usdc']);
});

test('nothing is sent when the transfer cannot be stored, or the log cannot be read', async () => {
  const unstored = world(reserved());
  unstored.steps.store = async () => false;
  assert.equal(await payGasTopUp(unstored.steps), 'pending');
  assert.deepEqual(unstored.state.sent, []);
  const unread = world(reserved());
  unread.steps.read = async () => { throw new Error('down'); };
  assert.equal(await payGasTopUp(unread.steps), 'pending');
  assert.deepEqual(unread.state.sent, []);
});

test('a dropped transfer stops holding back the order after five minutes', async () => {
  const { steps } = world({ status: 'SETTLING', coin: 'ETH', hash: '0xeth1', rawTx: 'eth', updatedAtMs: Date.now() - 6 * 60_000 }, { outcome: () => null });
  assert.equal(await payGasTopUp(steps), 'none');
});
