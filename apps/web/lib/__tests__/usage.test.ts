import assert from 'node:assert/strict';
import test from 'node:test';
import { Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { PARALLAX_TEAM_WALLETS, resolveTeamWallets } from '../teamWallets';
import {
  DEFAULT_PARALLAX_CCTP_ENTRY_ID,
  aggregateUsage,
  decodePurchaseEvent,
  fetchParallaxUsage,
  formatUsdcStroops,
  type RawSorobanEvent,
} from '../usage';

function encodePurchaseEvent(opts: {
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  topic0: 'cross_chain_stock_initiated' | 'cross_chain_stock_initiated_v2';
  user: string;
  ticker: string;
  amount: bigint;
  netBurned: bigint;
  fee?: bigint;
  xlmSpent?: bigint;
  destinationDomain?: number;
  seq?: bigint;
}): RawSorobanEvent {
  const payload: Record<string, unknown> = {
    amount: opts.amount,
    net_burned: opts.netBurned,
    fee: opts.fee ?? opts.amount - opts.netBurned,
    destination_domain: opts.destinationDomain ?? 6,
    seq: opts.seq ?? 1n,
  };
  if (opts.topic0 === 'cross_chain_stock_initiated_v2') {
    payload.xlm_spent = opts.xlmSpent ?? 0n;
  }

  return {
    id: opts.id,
    type: 'contract',
    ledger: opts.ledger,
    ledgerClosedAt: opts.ledgerClosedAt,
    contractId: DEFAULT_PARALLAX_CCTP_ENTRY_ID,
    txHash: opts.txHash,
    topic: [
      nativeToScVal(opts.topic0, { type: 'symbol' }).toXDR('base64'),
      nativeToScVal(opts.user, { type: 'address' }).toXDR('base64'),
      nativeToScVal(opts.ticker, { type: 'symbol' }).toXDR('base64'),
    ],
    value: nativeToScVal(payload).toXDR('base64'),
  };
}

function encodeAdminEvent(id: string, ledger: number): RawSorobanEvent {
  return {
    id,
    type: 'contract',
    ledger,
    ledgerClosedAt: '2026-12-28T12:24:30Z',
    contractId: DEFAULT_PARALLAX_CCTP_ENTRY_ID,
    txHash: '44846e5a6eab470670874285e2aa9c3f9d4eb0efa5d06fc74bd3bc70e9fe3381',
    topic: [nativeToScVal('cctp_entry_upgraded', { type: 'symbol' }).toXDR('base64')],
    value: nativeToScVal({ new_wasm_hash: Buffer.alloc(32, 1) }).toXDR('base64'),
  };
}

test('formatUsdcStroops formats 7-decimal stroops accurately without float loss', () => {
  assert.equal(formatUsdcStroops(0n), '0.00');
  assert.equal(formatUsdcStroops(21_923_940n), '2.19');
  assert.equal(formatUsdcStroops(21_923_940n, 7), '2.1923940');
  assert.equal(formatUsdcStroops(1_234_567_890_123_456n, 2), '123456789.01');
  assert.equal(formatUsdcStroops(-5_000_000n, 2), '-0.50');
});

test('decodePurchaseEvent decodes v1 and v2 purchase events and ignores admin events', () => {
  const userA = Keypair.random().publicKey();
  const userB = Keypair.random().publicKey();

  const v1 = decodePurchaseEvent(
    encodePurchaseEvent({
      id: '0001-0001',
      ledger: 66200001,
      ledgerClosedAt: '2026-12-27T10:00:00Z',
      txHash: 'txv1',
      topic0: 'cross_chain_stock_initiated',
      user: userA,
      ticker: 'NVDA',
      amount: 50_000_000n,
      netBurned: 49_500_000n,
      seq: 1n,
    })
  );
  assert.ok(v1);
  assert.equal(v1.version, 'v1');
  assert.equal(v1.user, userA);
  assert.equal(v1.ticker, 'NVDA');
  assert.equal(v1.amountStroops, 50_000_000n);
  assert.equal(v1.netBurnedStroops, 49_500_000n);

  const v2 = decodePurchaseEvent(
    encodePurchaseEvent({
      id: '0002-0001',
      ledger: 66234932,
      ledgerClosedAt: '2026-12-28T13:55:46Z',
      txHash: 'txv2',
      topic0: 'cross_chain_stock_initiated_v2',
      user: userB,
      ticker: 'AAPL',
      amount: 21_518_487n,
      netBurned: 21_518_480n,
      xlmSpent: 200_000_000n,
      seq: 6n,
    })
  );
  assert.ok(v2);
  assert.equal(v2.version, 'v2');
  assert.equal(v2.user, userB);
  assert.equal(v2.ticker, 'AAPL');
  assert.equal(v2.xlmSpentStroops, 200_000_000n);

  assert.equal(decodePurchaseEvent(encodeAdminEvent('0003-0001', 66233837)), null);
  assert.equal(
    decodePurchaseEvent({
      id: '0004-0001',
      ledger: 1,
      ledgerClosedAt: '2026-12-28T00:00:00Z',
      topic: ['invalid-base64', 'a', 'b'],
      value: xdr.ScVal.scvVoid().toXDR('base64'),
    }),
    null
  );
});

test('aggregateUsage excludes team wallets, deduplicates event IDs, and sums USDC', () => {
  const teamWallet = PARALLAX_TEAM_WALLETS[0]!.address;
  const userA = Keypair.random().publicKey();
  const userB = Keypair.random().publicKey();
  const extraTeam = Keypair.random().publicKey();

  const decoded = [
    encodePurchaseEvent({
      id: 'ev-team-1',
      ledger: 66234932,
      ledgerClosedAt: '2026-12-28T13:55:46Z',
      txHash: 'tx-team',
      topic0: 'cross_chain_stock_initiated_v2',
      user: teamWallet,
      ticker: 'NVDA',
      amount: 21_923_940n,
      netBurned: 21_923_940n,
    }),
    encodePurchaseEvent({
      id: 'ev-extra-team',
      ledger: 66234940,
      ledgerClosedAt: '2026-12-28T13:56:00Z',
      txHash: 'tx-extra-team',
      topic0: 'cross_chain_stock_initiated_v2',
      user: extraTeam,
      ticker: 'TSLA',
      amount: 100_000_000n,
      netBurned: 99_000_000n,
    }),
    encodePurchaseEvent({
      id: 'ev-user-a-1',
      ledger: 66240000,
      ledgerClosedAt: '2026-12-29T00:00:00Z',
      txHash: 'tx-a-1',
      topic0: 'cross_chain_stock_initiated',
      user: userA,
      ticker: 'NVDA',
      amount: 50_000_000n,
      netBurned: 49_500_000n,
    }),
    // Duplicate of ev-user-a-1 should be ignored
    encodePurchaseEvent({
      id: 'ev-user-a-1',
      ledger: 66240000,
      ledgerClosedAt: '2026-12-29T00:00:00Z',
      txHash: 'tx-a-1',
      topic0: 'cross_chain_stock_initiated',
      user: userA,
      ticker: 'NVDA',
      amount: 50_000_000n,
      netBurned: 49_500_000n,
    }),
    encodePurchaseEvent({
      id: 'ev-user-a-2',
      ledger: 66240500,
      ledgerClosedAt: '2026-12-29T01:00:00Z',
      txHash: 'tx-a-2',
      topic0: 'cross_chain_stock_initiated_v2',
      user: userA,
      ticker: 'AAPL',
      amount: 25_000_000n,
      netBurned: 24_750_000n,
    }),
    encodePurchaseEvent({
      id: 'ev-user-b-1',
      ledger: 66241000,
      ledgerClosedAt: '2026-12-29T02:00:00Z',
      txHash: 'tx-b-1',
      topic0: 'cross_chain_stock_initiated_v2',
      user: userB,
      ticker: 'NVDA',
      amount: 125_000_000n,
      netBurned: 124_000_000n,
    }),
  ]
    .map(decodePurchaseEvent)
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const report = aggregateUsage(
    decoded,
    PARALLAX_TEAM_WALLETS,
    {
      rpcUrl: 'https://mainnet.sorobanrpc.com',
      contractId: DEFAULT_PARALLAX_CCTP_ENTRY_ID,
      oldestLedger: 66190000,
      latestLedger: 66320000,
      startLedger: 66190000,
      pagesScanned: 3,
      rawEventsScanned: 6,
      truncated: false,
      fetchedAt: '2027-01-02T00:00:00.000Z',
    },
    extraTeam.toLowerCase()
  );

  assert.equal(report.distinctWallets, 2);
  assert.equal(report.completedPurchases, 3);
  assert.equal(report.totalUsdcStroops, '200000000');
  assert.equal(report.totalUsdc, '20.00');
  assert.equal(report.netBurnedUsdcStroops, '198250000');
  assert.equal(report.netBurnedUsdc, '19.82');

  assert.equal(report.byTicker.length, 2);
  assert.equal(report.byTicker[0]!.ticker, 'NVDA');
  assert.equal(report.byTicker[0]!.purchases, 2);
  assert.equal(report.byTicker[0]!.distinctWallets, 2);
  assert.equal(report.byTicker[0]!.totalUsdc, '17.50');
  assert.equal(report.byTicker[1]!.ticker, 'AAPL');
  assert.equal(report.byTicker[1]!.purchases, 1);
  assert.equal(report.byTicker[1]!.totalUsdc, '2.50');

  assert.equal(report.excludedTeam.walletCount, 2);
  assert.equal(report.excludedTeam.activeTeamWallets, 2);
  assert.equal(report.excludedTeam.purchases, 2);
  assert.equal(report.excludedTeam.totalUsdcStroops, '121923940');
  assert.equal(report.excludedTeam.totalUsdc, '12.19');
});

test('fetchParallaxUsage paginates across empty RPC chunks via cursor', async () => {
  const userA = Keypair.random().publicKey();
  const teamWallet = PARALLAX_TEAM_WALLETS[0]!.address;

  const event1 = encodeAdminEvent('adm-1', 66200005);
  const event2 = encodePurchaseEvent({
    id: 'buy-team',
    ledger: 66210000,
    ledgerClosedAt: '2026-12-28T10:00:00Z',
    txHash: 'tx-t',
    topic0: 'cross_chain_stock_initiated_v2',
    user: teamWallet,
    ticker: 'NVDA',
    amount: 30_000_000n,
    netBurned: 29_900_000n,
  });
  const event3 = encodePurchaseEvent({
    id: 'buy-ext',
    ledger: 66220000,
    ledgerClosedAt: '2026-12-29T10:00:00Z',
    txHash: 'tx-e',
    topic0: 'cross_chain_stock_initiated_v2',
    user: userA,
    ticker: 'MSFT',
    amount: 75_000_000n,
    netBurned: 74_500_000n,
  });

  let getEventsCalls = 0;
  const mockFetch: typeof fetch = (async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      method: string;
      params?: { startLedger?: number; pagination?: { cursor?: string; limit?: number } };
    };

    if (body.method === 'getLatestLedger') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { sequence: 66230000 } }));
    }

    getEventsCalls += 1;
    // Call 1: probe for oldestLedger
    if (getEventsCalls === 1) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: { events: [], oldestLedger: 66190000, latestLedger: 66230000 },
        })
      );
    }
    // Call 2: empty ledger chunk with advancing cursor
    if (getEventsCalls === 2) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: { events: [], cursor: 'cursor-1', oldestLedger: 66190000, latestLedger: 66230000 },
        })
      );
    }
    // Call 3: admin + team event + next cursor
    if (getEventsCalls === 3) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          result: {
            events: [event1, event2],
            cursor: 'cursor-2',
            oldestLedger: 66190000,
            latestLedger: 66230000,
          },
        })
      );
    }
    // Call 4: external event + terminal cursor
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: {
          events: [event3],
          cursor: 'cursor-2',
          oldestLedger: 66190000,
          latestLedger: 66230000,
        },
      })
    );
  }) as typeof fetch;

  const report = await fetchParallaxUsage({
    fetchImpl: mockFetch,
    now: new Date('2027-01-02T12:00:00Z'),
  });

  assert.equal(report.meta.pagesScanned, 3);
  assert.equal(report.meta.rawEventsScanned, 3);
  assert.equal(report.distinctWallets, 1);
  assert.equal(report.completedPurchases, 1);
  assert.equal(report.totalUsdc, '7.50');
  assert.equal(report.excludedTeam.purchases, 1);
  assert.equal(report.excludedTeam.totalUsdc, '3.00');
  assert.equal(resolveTeamWallets().entries.length >= 1, true);
});
