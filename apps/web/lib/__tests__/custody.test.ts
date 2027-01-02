import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DINARI_BASE_REFERENCES,
  DINARI_SANDBOX_BASE_URL,
  DinariSandboxAdapter,
  buildInstitutionalReceipt,
  verifyInstitutionalReceipt,
} from '../server/custody';

test('DinariSandboxAdapter fails closed with NOT_CONFIGURED when API keys are unset (no fake data)', async () => {
  const adapter = new DinariSandboxAdapter({ apiKeyId: '', apiSecretKey: '' });
  const status = adapter.getStatus();

  assert.equal(status.configured, false);
  assert.equal(status.environment, 'sandbox');
  assert.equal(status.targetMarket, 'US_AND_GLOBAL');
  assert.equal(status.kycMode, 'DEFERRED');
  assert.equal(status.baseUrl, DINARI_SANDBOX_BASE_URL);
  assert.equal(DINARI_BASE_REFERENCES.chainId, 8453);

  const stocks = await adapter.listStocks(['NVDA']);
  assert.equal(stocks.ok, false);
  if (!stocks.ok) assert.equal(stocks.code, 'NOT_CONFIGURED');

  const splits = await adapter.listSplits('NVDA');
  assert.equal(splits.ok, false);
  if (!splits.ok) assert.equal(splits.code, 'NOT_CONFIGURED');
});

test('DinariSandboxAdapter sends exact v2 auth headers and normalizes stocks, splits, dividends, and sandbox orders', async () => {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, method, headers, body: typeof init?.body === 'string' ? init.body : undefined });

    if (url.includes('/api/v2/market_data/stocks/splits')) {
      return new Response(
        JSON.stringify([
          {
            id: 'spl_1',
            stock_id: 'stk_nvda',
            symbol: 'NVDA',
            split_from: '1',
            split_to: '10',
            ex_date: '2024-06-10',
            status: 'COMPLETED',
          },
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/dividends')) {
      return new Response(
        JSON.stringify([{ ex_date: '2026-12-04', pay_date: '2026-12-26', rate: '0.01', currency: 'USD' }]),
        { status: 200 }
      );
    }
    if (url.includes('/api/v2/market_data/stocks')) {
      return new Response(
        JSON.stringify([
          {
            id: 'stk_nvda',
            symbol: 'NVDA',
            name: 'NVIDIA Corporation',
            cusip: '67066G104',
            is_fractionable: true,
            is_tradable: true,
            tokens: [
              {
                chain_id: 'eip155:8453',
                symbol: 'NVDA.d',
                address: '0x1111111111111111111111111111111111111111',
              },
            ],
          },
        ]),
        { status: 200 }
      );
    }
    if (url.includes('/order_requests/eip155')) {
      return new Response(
        JSON.stringify({ id: 'ord_sbx_1', status: 'SUBMITTED', created_dt: '2027-01-02T10:00:00Z' }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ is_market_open: false, current_session: 'CLOSED' }), { status: 200 });
  };

  const adapter = new DinariSandboxAdapter({
    apiKeyId: 'sbx_key_id',
    apiSecretKey: 'sbx_key_secret',
    fetchFn: fakeFetch,
  });

  const stocks = await adapter.listStocks(['NVDA']);
  assert.equal(stocks.ok, true);
  if (stocks.ok) {
    assert.equal(stocks.data.length, 1);
    assert.equal(stocks.data[0]!.ticker, 'NVDA');
    assert.equal(stocks.data[0]!.cusip, '67066G104');
    assert.equal(stocks.data[0]!.tokens[0]!.chainId, 8453);
  }

  const splits = await adapter.listSplits('NVDA');
  assert.equal(splits.ok, true);
  if (splits.ok) {
    assert.equal(splits.data[0]!.kind, 'SPLIT');
    assert.equal(splits.data[0]!.ratioTo, '10');
  }

  const divs = await adapter.listDividends('stk_nvda');
  assert.equal(divs.ok, true);
  if (divs.ok) assert.equal(divs.data[0]!.rateUsd, '0.01');

  const ord = await adapter.submitSandboxOrder({
    accountId: 'acc_sbx_1',
    stockId: 'stk_nvda',
    ticker: 'NVDA',
    side: 'BUY',
    orderType: 'MARKET',
    paymentTokenAddress: DINARI_BASE_REFERENCES.usdPlusBaseMainnet,
    paymentAmountUsd: '10.00',
    chainId: DINARI_BASE_REFERENCES.sandboxChainId,
  });
  assert.equal(ord.ok, true);
  if (ord.ok) assert.equal(ord.data.orderId, 'ord_sbx_1');

  // Verify auth headers sent on every call
  for (const c of calls) {
    assert.equal(c.headers['X-API-Key-Id'], 'sbx_key_id');
    assert.equal(c.headers['X-API-Secret-Key'], 'sbx_key_secret');
  }
});

test('DinariSandboxAdapter refuses order submission against non-sandbox base URLs', async () => {
  const adapter = new DinariSandboxAdapter({
    apiKeyId: 'k',
    apiSecretKey: 's',
    baseUrl: 'https://api-enterprise.dinari.com',
  });
  const res = await adapter.submitSandboxOrder({
    accountId: 'acc_1',
    stockId: 'stk_1',
    ticker: 'NVDA',
    side: 'BUY',
    orderType: 'MARKET',
    paymentTokenAddress: DINARI_BASE_REFERENCES.usdPlusBaseMainnet,
    paymentAmountUsd: '10',
    chainId: 8453,
  });
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.code, 'SANDBOX_ONLY');
});

test('LedgerScan-style InstitutionalOrderReceipt produces a deterministic, tamper-evident SHA-256 fingerprint', () => {
  const receipt = buildInstitutionalReceipt({
    orderId: 'vault-order-42',
    createdAt: '2027-01-02T14:00:00Z',
    networkMode: 'testnet',
    source: 'agent_vault',
    ticker: 'nvda',
    symbol: 'NVDAc',
    cusip: '67066G104',
    backingModel: 'DTC_1_TO_1',
    jurisdictionScope: 'US_AND_GLOBAL',
    complianceStatus: 'DEFERRED_NO_KYC',
    payAsset: 'USDC',
    spentAmount: '10.0000000',
    minSharesWad: '50000000000000000',
    deliveredShares: '0.07250000',
    stellarTxHash: 'abc123',
    cctpAttestationStatus: 'CONFIRMED',
    destinationChain: 'base-sepolia',
    destinationTxHash: '0xdef456',
    deliveryRecipient: '0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1',
  });

  assert.equal(receipt.schemaVersion, 'parallax.receipt.v1');
  assert.equal(receipt.ticker, 'NVDA');
  assert.equal(receipt.reconciliationStatus, 'MATCHED');
  assert.match(receipt.fingerprintSha256, /^[0-9a-f]{64}$/);
  assert.equal(verifyInstitutionalReceipt(receipt), true);

  const tampered = { ...receipt, deliveredShares: '9.99999999' };
  assert.equal(verifyInstitutionalReceipt(tampered), false);
});
