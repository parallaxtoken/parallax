import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROBINHOOD_CHAIN_SPEC,
  ROBINHOOD_VERIFIED_STOCKS,
  DESTINATION_NETWORKS,
  isRobinhoodJurisdictionRestricted,
  robinhoodRawToUnderlyingSharesWad,
} from '@parallax/registry';
import { buildRobinhoodConnectUrl } from '../robinhoodConnect';

test('Robinhood Chain 4663 registry spec & 9 flagship ERC-8056 tokens are configured', () => {
  assert.equal(ROBINHOOD_CHAIN_SPEC.id, 4663);
  assert.equal(DESTINATION_NETWORKS.robinhood.routeModeEnum, 3);
  assert.equal(DESTINATION_NETWORKS.robinhood.cctpDomain, 6);
  assert.equal(ROBINHOOD_VERIFIED_STOCKS.NVDA.address, '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC');
  assert.equal(ROBINHOOD_VERIFIED_STOCKS.NVDA.decimals, 18);
  assert.equal(Object.keys(ROBINHOOD_VERIFIED_STOCKS).length, 9);
});

test('ERC-8056 robinhoodRawToUnderlyingSharesWad computes exact fixed-point shares', () => {
  const WAD = 10n ** 18n;
  // 1.0 raw NVDA token * 1.001881931119260730 multiplier = 1.001881931119260730 underlying shares
  const mult = 1_001881931119260730n;
  assert.equal(robinhoodRawToUnderlyingSharesWad(WAD, mult), mult);
  // 10 raw tokens at 1.005 multiplier = 10.05 shares
  assert.equal(robinhoodRawToUnderlyingSharesWad(10n * WAD, 1_005000000000000000n), 10_050000000000000000n);
  // Post 4-for-1 split: 1.0 raw token * 4.0 multiplier = 4.0 underlying shares (passes 3.9 minSharesWad floor!)
  const splitShares = robinhoodRawToUnderlyingSharesWad(WAD, 4n * WAD);
  assert.equal(splitShares, 4n * WAD);
  assert.ok(splitShares >= 3_900000000000000000n);
  // Zero / negative guards
  assert.equal(robinhoodRawToUnderlyingSharesWad(0n, mult), 0n);
});

test('isRobinhoodJurisdictionRestricted enforces RHJ Reg S / FSMA Section 21 blocks', () => {
  for (const blocked of ['US', 'us', 'GB', 'CA', 'CH', 'AE', 'KP', 'IR']) {
    assert.equal(isRobinhoodJurisdictionRestricted(blocked), true, `expected ${blocked} restricted`);
  }
  for (const allowed of ['DE', 'FR', 'NL', 'ES', 'NG', 'SG', 'BR', 'JP', null, undefined, '']) {
    assert.equal(isRobinhoodJurisdictionRestricted(allowed), false, `expected ${String(allowed)} allowed`);
  }
});

test('buildRobinhoodConnectUrl returns null without partner app ID and builds valid applink when configured', () => {
  const prev = process.env.NEXT_PUBLIC_ROBINHOOD_CONNECT_APP_ID;
  try {
    delete process.env.NEXT_PUBLIC_ROBINHOOD_CONNECT_APP_ID;
    assert.equal(
      buildRobinhoodConnectUrl({ walletAddress: '0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1' }),
      null
    );

    process.env.NEXT_PUBLIC_ROBINHOOD_CONNECT_APP_ID = 'parallax-test-app';
    const url = buildRobinhoodConnectUrl({
      walletAddress: '0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1',
      assetCode: 'USDC',
      network: 'BASE',
      fiatAmount: 100,
    });
    assert.ok(url?.startsWith('https://applink.robinhood.com/u/connect?'));
    assert.ok(url?.includes('applicationId=parallax-test-app'));
    assert.ok(url?.includes('walletAddress=0x7BA41Dd2041AC7eb115bBaF48184C8d35a06F4B1'));
    assert.ok(url?.includes('supportedAssets=USDC'));
    assert.ok(url?.includes('fiatAmount=100'));
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_ROBINHOOD_CONNECT_APP_ID;
    else process.env.NEXT_PUBLIC_ROBINHOOD_CONNECT_APP_ID = prev;
  }
});
