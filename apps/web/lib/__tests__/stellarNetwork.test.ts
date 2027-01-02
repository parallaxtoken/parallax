import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STELLAR_MAINNET,
  STELLAR_MAINNET_CCTP,
  STELLAR_TESTNET,
} from '@parallax/registry';
import {
  STELLAR_MAINNET_AQUARIUS_POOL_ID,
  STELLAR_MAINNET_CONTRACT_IDS,
  STELLAR_TESTNET_MOCK_AQUARIUS_POOL_ID,
  STELLAR_TESTNET_SANDBOX_CCTP_ENTRY_ID,
  assertTestnetIsolation,
  buildStellarExplorerTxUrl,
  resolveBuyPageNetworkConfig,
} from '../stellarNetwork';

const MAINNET_ENV = {
  NEXT_PUBLIC_STELLAR_NETWORK: 'mainnet',
  NEXT_PUBLIC_STELLAR_RPC_URL: 'https://mainnet.sorobanrpc.com',
  NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE: STELLAR_MAINNET.networkPassphrase,
  NEXT_PUBLIC_STELLAR_CCTP_ENTRY_ID: STELLAR_MAINNET.parallaxCctpEntryContractId!,
};

test('1. Testnet mode targets AGENTS.md Testnet sandbox and never uses Mainnet contracts or passphrase', () => {
  const cfg = resolveBuyPageNetworkConfig(true, MAINNET_ENV);

  assert.equal(cfg.mode, 'testnet');
  assert.equal(cfg.isTestnet, true);
  assert.equal(cfg.label, 'Testnet');
  assert.equal(cfg.cctpEntryContractId, STELLAR_TESTNET_SANDBOX_CCTP_ENTRY_ID);
  assert.equal(cfg.xlmSwapPoolContractId, STELLAR_TESTNET_MOCK_AQUARIUS_POOL_ID);
  assert.equal(cfg.networkPassphrase, STELLAR_TESTNET.networkPassphrase);
  assert.equal(cfg.rpcUrl, STELLAR_TESTNET.rpcUrl);
  assert.equal(cfg.horizonUrl, STELLAR_TESTNET.horizonUrl);

  // Never uses any Mainnet contract ID or Mainnet passphrase
  assert.notEqual(cfg.networkPassphrase, STELLAR_MAINNET.networkPassphrase);
  assert.equal(STELLAR_MAINNET_CONTRACT_IDS.has(cfg.cctpEntryContractId), false);
  assert.equal(STELLAR_MAINNET_CONTRACT_IDS.has(cfg.xlmSwapPoolContractId), false);
  assert.notEqual(cfg.cctpEntryContractId, STELLAR_MAINNET.parallaxCctpEntryContractId);
  assert.notEqual(cfg.xlmSwapPoolContractId, STELLAR_MAINNET_AQUARIUS_POOL_ID);
  assert.notEqual(cfg.rpcUrl, STELLAR_MAINNET.rpcUrl);
  assert.notEqual(cfg.horizonUrl, STELLAR_MAINNET.horizonUrl);
});

test('2. Default switch (off) resolves Mainnet when deployment env is mainnet', () => {
  const cfg = resolveBuyPageNetworkConfig(false, MAINNET_ENV);

  assert.equal(cfg.mode, 'mainnet');
  assert.equal(cfg.isTestnet, false);
  assert.equal(cfg.label, 'Mainnet');
  assert.equal(cfg.networkPassphrase, STELLAR_MAINNET.networkPassphrase);
  assert.equal(cfg.cctpEntryContractId, STELLAR_MAINNET.parallaxCctpEntryContractId);
  assert.equal(cfg.xlmSwapPoolContractId, STELLAR_MAINNET_AQUARIUS_POOL_ID);
  assert.equal(cfg.rpcUrl, STELLAR_MAINNET.rpcUrl);
  assert.equal(cfg.horizonUrl, STELLAR_MAINNET.horizonUrl);
});

test('3. Default switch (off) falls back to Testnet sandbox when env is not mainnet', () => {
  const cfg = resolveBuyPageNetworkConfig(false, {});

  assert.equal(cfg.mode, 'testnet');
  assert.equal(cfg.isTestnet, true);
  assert.equal(cfg.cctpEntryContractId, STELLAR_TESTNET_SANDBOX_CCTP_ENTRY_ID);
  assert.equal(cfg.networkPassphrase, STELLAR_TESTNET.networkPassphrase);
  assert.equal(STELLAR_MAINNET_CONTRACT_IDS.has(cfg.cctpEntryContractId), false);
});

test('4. assertTestnetIsolation rejects every known Mainnet contract ID and Mainnet passphrase', () => {
  const validTestnet = resolveBuyPageNetworkConfig(true, MAINNET_ENV);
  assert.doesNotThrow(() => assertTestnetIsolation(validTestnet));

  // Mainnet passphrase must throw
  assert.throws(
    () =>
      assertTestnetIsolation({
        ...validTestnet,
        networkPassphrase: STELLAR_MAINNET.networkPassphrase,
      }),
    /Mainnet network passphrase/,
  );

  // Every Mainnet contract ID must throw for cctpEntryContractId
  for (const mainnetId of [
    STELLAR_MAINNET.parallaxCctpEntryContractId!,
    STELLAR_MAINNET.parallaxRouterContractId!,
    STELLAR_MAINNET.usdcContractId!,
    STELLAR_MAINNET_CCTP.tokenMessengerMinter,
    STELLAR_MAINNET_CCTP.messageTransmitter,
    STELLAR_MAINNET_CCTP.cctpForwarder,
  ]) {
    assert.throws(
      () =>
        assertTestnetIsolation({
          ...validTestnet,
          cctpEntryContractId: mainnetId,
        }),
      /Mainnet contract/,
    );
  }

  // Mainnet Aquarius pool must throw for xlmSwapPoolContractId
  assert.throws(
    () =>
      assertTestnetIsolation({
        ...validTestnet,
        xlmSwapPoolContractId: STELLAR_MAINNET_AQUARIUS_POOL_ID,
      }),
    /Mainnet swap pool/,
  );

  // Mainnet RPC and Horizon URLs must throw
  assert.throws(
    () =>
      assertTestnetIsolation({
        ...validTestnet,
        rpcUrl: STELLAR_MAINNET.rpcUrl,
      }),
    /Mainnet RPC URL/,
  );
  assert.throws(
    () =>
      assertTestnetIsolation({
        ...validTestnet,
        horizonUrl: STELLAR_MAINNET.horizonUrl,
      }),
    /Mainnet Horizon URL/,
  );
});

test('5. buildStellarExplorerTxUrl routes Testnet hashes to testnet explorer and Mainnet to public', () => {
  const hash = 'a'.repeat(64);
  assert.equal(
    buildStellarExplorerTxUrl('testnet', hash),
    `https://stellar.expert/explorer/testnet/tx/${hash}`,
  );
  assert.equal(
    buildStellarExplorerTxUrl('mainnet', hash),
    `https://stellar.expert/explorer/public/tx/${hash}`,
  );
});
