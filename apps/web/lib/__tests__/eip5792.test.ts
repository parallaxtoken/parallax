import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectEip5792AtomicSupport,
  sendEip5792AtomicBatch,
} from '../eip5792';

const TEST_ADDR = '0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1' as const;
const CALLS = [
  { to: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as const, data: '0x095ea7b3' as const },
  { to: '0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3' as const, data: '0x12345678' as const },
];

test('detectEip5792AtomicSupport returns atomic for EIP-5792 v2.0.0 supported status', async () => {
  const walletClient = {
    request: async ({ method }: { method: string }) => {
      assert.equal(method, 'wallet_getCapabilities');
      return { '0x2105': { atomic: { status: 'supported' } } };
    },
  };
  const res = await detectEip5792AtomicSupport({ walletClient, from: TEST_ADDR });
  assert.equal(res, 'atomic');
});

test('detectEip5792AtomicSupport returns atomic for ready (EIP-7702 upgradable) or v1.0 atomicBatch', async () => {
  const readyClient = {
    request: async () => ({ '0x2105': { atomic: { status: 'ready' } } }),
  };
  assert.equal(await detectEip5792AtomicSupport({ walletClient: readyClient, from: TEST_ADDR }), 'atomic');

  const legacyClient = {
    request: async () => ({ '0x2105': { atomicBatch: { supported: true } } }),
  };
  assert.equal(await detectEip5792AtomicSupport({ walletClient: legacyClient, from: TEST_ADDR }), 'atomic');
});

test('detectEip5792AtomicSupport falls back cleanly to sequential for plain EOA or unsupported RPC', async () => {
  const unsupportedClient = {
    request: async () => {
      throw new Error('Method wallet_getCapabilities not found');
    },
  };
  assert.equal(await detectEip5792AtomicSupport({ walletClient: unsupportedClient, from: TEST_ADDR }), 'sequential');

  const eoaClient = {
    request: async () => ({ '0x2105': { atomic: { status: 'unsupported' } } }),
  };
  assert.equal(await detectEip5792AtomicSupport({ walletClient: eoaClient, from: TEST_ADDR }), 'sequential');
});

test('sendEip5792AtomicBatch uses v2.0.0 atomicRequired first and confirms receipt', async () => {
  const seenMethods: string[] = [];
  const walletClient = {
    request: async ({ method, params }: { method: string; params: unknown[] }) => {
      seenMethods.push(method);
      if (method === 'wallet_sendCalls') {
        const p = params[0] as { version?: string; atomicRequired?: boolean };
        assert.equal(p.version, '2.0.0');
        assert.equal(p.atomicRequired, true);
        return { id: 'batch-1' };
      }
      if (method === 'wallet_getCallsStatus') {
        return { status: 200, receipts: [{ transactionHash: '0xabc123', status: '0x1' }] };
      }
      throw new Error('unexpected method');
    },
  };
  const out = await sendEip5792AtomicBatch({ walletClient, from: TEST_ADDR, calls: CALLS });
  assert.equal(out.batched, true);
  assert.equal(out.pendingHashless, false);
  assert.equal(out.txHash, '0xabc123');
  assert.deepEqual(seenMethods, ['wallet_sendCalls', 'wallet_getCallsStatus']);
});

test('sendEip5792AtomicBatch stops immediately on user rejection (code 4001) without opening 2nd popup', async () => {
  let sendCallsCount = 0;
  const walletClient = {
    request: async () => {
      sendCallsCount += 1;
      throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
    },
  };
  await assert.rejects(
    () => sendEip5792AtomicBatch({ walletClient, from: TEST_ADDR, calls: CALLS }),
    /User rejected/i
  );
  assert.equal(sendCallsCount, 1);
});
