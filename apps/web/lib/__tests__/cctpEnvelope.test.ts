import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Account,
  Keypair,
  StrKey,
  TransactionBuilder,
  type xdr,
} from '@stellar/stellar-sdk';
import { ParallaxCctpClient } from '@parallaxtoken/stellar-sdk';
import { encodeEvmRecipient32, encodeSolanaRecipient32 } from '@parallax/registry';
import {
  base58Encode,
  decodeRecipient32,
  extractBuyIntentFromStellarEnvelope,
} from '../cctpEnvelope';

const MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';
const EXPECTED_CONTRACT_ID = 'CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3';
const SPOOFED_CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 0xaa));
const BASE_SETTLER_EVM = '0x1111111111111111111111111111111111111111';
const USER_EVM_MIXED = '0x7BA41dD2041Ac7eB115bBaf48184c8D35A06F4B1';
const USER_EVM_LOWER = USER_EVM_MIXED.toLowerCase();
const USER_SOLANA = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';
const SOLANA_SETTLER = '11111111111111111111111111111112';
const DEADLINE_SEC = 1_767_000_000n;

function bytesToHexPrefixed(bytes: Uint8Array): string {
  return `0x${Buffer.from(bytes).toString('hex').toLowerCase()}`;
}

function buildEnvelopeXdr(user: string, op: xdr.Operation): string {
  const source = new Account(user, '1');
  const tx = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: MAINNET_PASSPHRASE,
  })
    .addOperation(op)
    .setTimeout(60)
    .build();
  return tx.toXDR();
}

test('1. buy_stock_cross_chain (v1) extracts v1 fields with null deliveryRecipient', () => {
  const user = Keypair.random().publicKey();
  const client = new ParallaxCctpClient({
    contractId: EXPECTED_CONTRACT_ID,
    networkPassphrase: MAINNET_PASSPHRASE,
  });
  const mintRecipient32 = encodeEvmRecipient32(BASE_SETTLER_EVM);
  const op = client.buildBuyStockCrossChainOp({
    user,
    amountStroops: 12_5000000n,
    destinationDomain: 6,
    routeMode: 0,
    mintRecipient32,
    ticker: 'NVDA',
    minSharesWad: 100_0000000000000000n,
    maxFeeStroops: 50000n,
    maxWrapperFeeStroops: 250000n,
    approvalExpirationLedger: 60_000_000,
    deadlineSec: DEADLINE_SEC,
  });

  const result = extractBuyIntentFromStellarEnvelope(
    buildEnvelopeXdr(user, op),
    EXPECTED_CONTRACT_ID
  );

  assert.equal(result.intentVersion, 'v1');
  assert.equal(result.user, user);
  assert.equal(result.ticker, 'NVDA');
  assert.equal(result.destinationDomain, 6);
  assert.equal(result.routeMode, 0);
  assert.equal(result.amountStroops, 12_5000000n);
  assert.equal(result.xlmAmountStroops, null);
  assert.equal(result.minUsdcOutStroops, null);
  assert.equal(result.minSharesWad, 100_0000000000000000n);
  assert.equal(result.deadlineSec, DEADLINE_SEC);
  assert.equal(result.mintRecipientHex, bytesToHexPrefixed(mintRecipient32));
  assert.equal(result.deliveryRecipient, null);
  assert.equal(result.useContractSwap, false);
});

test('2. buy_stock_cross_chain_v2 (EVM domain 6) decodes deliveryRecipient and mintRecipientHex', () => {
  const user = Keypair.random().publicKey();
  const client = new ParallaxCctpClient({
    contractId: EXPECTED_CONTRACT_ID,
    networkPassphrase: MAINNET_PASSPHRASE,
  });
  const mintRecipient32 = encodeEvmRecipient32(BASE_SETTLER_EVM);
  const deliveryRecipient32 = encodeEvmRecipient32(USER_EVM_MIXED);
  const op = client.buildBuyStockCrossChainV2Op({
    user,
    amountStroops: 5_0000000n,
    destinationDomain: 6,
    routeMode: 0,
    mintRecipient32,
    deliveryRecipient32,
    ticker: 'AAPL',
    minSharesWad: 20_0000000000000000n,
    maxFeeStroops: 50000n,
    maxWrapperFeeStroops: 250000n,
    approvalExpirationLedger: 60_000_000,
    deadlineSec: DEADLINE_SEC,
  });

  const result = extractBuyIntentFromStellarEnvelope(
    buildEnvelopeXdr(user, op),
    EXPECTED_CONTRACT_ID
  );

  assert.equal(result.intentVersion, 'v2');
  assert.equal(result.user, user);
  assert.equal(result.ticker, 'AAPL');
  assert.equal(result.destinationDomain, 6);
  assert.equal(result.routeMode, 0);
  assert.equal(result.amountStroops, 5_0000000n);
  assert.equal(result.xlmAmountStroops, null);
  assert.equal(result.minUsdcOutStroops, null);
  assert.equal(result.deadlineSec, DEADLINE_SEC);
  assert.equal(result.mintRecipientHex, bytesToHexPrefixed(mintRecipient32));
  assert.equal(result.deliveryRecipient, USER_EVM_LOWER);
  assert.equal(result.useContractSwap, false);
});

test('3. buy_stock_cross_chain_with_xlm (EVM domain 6, useContractSwap: true)', () => {
  const user = Keypair.random().publicKey();
  const client = new ParallaxCctpClient({
    contractId: EXPECTED_CONTRACT_ID,
    networkPassphrase: MAINNET_PASSPHRASE,
  });
  const mintRecipient32 = encodeEvmRecipient32(BASE_SETTLER_EVM);
  const deliveryRecipient32 = encodeEvmRecipient32(USER_EVM_MIXED);
  const op = client.buildBuyStockCrossChainWithXlmOp({
    user,
    xlmAmountStroops: 30_0000000n,
    minUsdcOutStroops: 3_4000000n,
    destinationDomain: 6,
    routeMode: 2,
    mintRecipient32,
    deliveryRecipient32,
    ticker: 'TSLA',
    minSharesWad: 10_0000000000000000n,
    maxFeeStroops: 50000n,
    maxWrapperFeeStroops: 250000n,
    approvalExpirationLedger: 60_000_000,
    deadlineSec: DEADLINE_SEC,
    useContractSwap: true,
  });

  const result = extractBuyIntentFromStellarEnvelope(
    buildEnvelopeXdr(user, op),
    EXPECTED_CONTRACT_ID
  );

  assert.equal(result.intentVersion, 'xlm_v2');
  assert.equal(result.user, user);
  assert.equal(result.ticker, 'TSLA');
  assert.equal(result.destinationDomain, 6);
  assert.equal(result.routeMode, 2);
  assert.equal(result.amountStroops, null);
  assert.equal(result.xlmAmountStroops, 30_0000000n);
  assert.equal(result.minUsdcOutStroops, 3_4000000n);
  assert.equal(result.minSharesWad, 10_0000000000000000n);
  assert.equal(result.deadlineSec, DEADLINE_SEC);
  assert.equal(result.mintRecipientHex, bytesToHexPrefixed(mintRecipient32));
  assert.equal(result.deliveryRecipient, USER_EVM_LOWER);
  assert.equal(result.useContractSwap, true);
});

test('4. buy_stock_cross_chain_with_xlm (Solana domain 5, useContractSwap: false)', () => {
  const user = Keypair.random().publicKey();
  const client = new ParallaxCctpClient({
    contractId: EXPECTED_CONTRACT_ID,
    networkPassphrase: MAINNET_PASSPHRASE,
  });
  const mintRecipient32 = encodeSolanaRecipient32(SOLANA_SETTLER);
  const deliveryRecipient32 = encodeSolanaRecipient32(USER_SOLANA);
  const op = client.buildBuyStockCrossChainWithXlmOp({
    user,
    xlmAmountStroops: 45_0000000n,
    minUsdcOutStroops: 5_0000000n,
    destinationDomain: 5,
    routeMode: 1,
    mintRecipient32,
    deliveryRecipient32,
    ticker: 'MSFT',
    minSharesWad: 1_0000000000000000n,
    maxFeeStroops: 50000n,
    maxWrapperFeeStroops: 250000n,
    approvalExpirationLedger: 60_000_000,
    deadlineSec: DEADLINE_SEC,
    useContractSwap: false,
  });

  const result = extractBuyIntentFromStellarEnvelope(
    buildEnvelopeXdr(user, op),
    EXPECTED_CONTRACT_ID
  );

  assert.equal(result.intentVersion, 'xlm_v2');
  assert.equal(result.user, user);
  assert.equal(result.ticker, 'MSFT');
  assert.equal(result.destinationDomain, 5);
  assert.equal(result.routeMode, 1);
  assert.equal(result.amountStroops, null);
  assert.equal(result.xlmAmountStroops, 45_0000000n);
  assert.equal(result.minUsdcOutStroops, 5_0000000n);
  assert.equal(result.mintRecipientHex, bytesToHexPrefixed(mintRecipient32));
  assert.equal(result.deliveryRecipient, USER_SOLANA);
  assert.equal(result.useContractSwap, false);
});

test('5. spoofed contract ID != expectedContractId is ignored (M10 guard)', () => {
  const user = Keypair.random().publicKey();
  const spoofedClient = new ParallaxCctpClient({
    contractId: SPOOFED_CONTRACT_ID,
    networkPassphrase: MAINNET_PASSPHRASE,
  });
  const mintRecipient32 = encodeEvmRecipient32(BASE_SETTLER_EVM);
  const deliveryRecipient32 = encodeEvmRecipient32(USER_EVM_MIXED);
  const op = spoofedClient.buildBuyStockCrossChainV2Op({
    user,
    amountStroops: 10_0000000n,
    destinationDomain: 6,
    routeMode: 0,
    mintRecipient32,
    deliveryRecipient32,
    ticker: 'NVDA',
    minSharesWad: 1n,
    maxFeeStroops: 50000n,
    maxWrapperFeeStroops: 250000n,
    approvalExpirationLedger: 60_000_000,
    deadlineSec: DEADLINE_SEC,
  });

  const result = extractBuyIntentFromStellarEnvelope(
    buildEnvelopeXdr(user, op),
    EXPECTED_CONTRACT_ID
  );

  assert.equal(result.intentVersion, null);
  assert.equal(result.user, null);
  assert.equal(result.ticker, null);
  assert.equal(result.destinationDomain, null);
  assert.equal(result.deliveryRecipient, null);
  assert.equal(result.mintRecipientHex, null);
});

test('6. decodeRecipient32 rejects malformed EVM prefix, all-zero, wrong length, and unknown domain', () => {
  const validEvm = encodeEvmRecipient32(USER_EVM_MIXED);
  for (const domain of [0, 3, 6, 37]) {
    assert.equal(decodeRecipient32(validEvm, domain), USER_EVM_LOWER);
  }

  const badPrefix = new Uint8Array(validEvm);
  badPrefix[0] = 0x01;
  assert.equal(decodeRecipient32(badPrefix, 6), null);

  const badPrefixLastByte = new Uint8Array(validEvm);
  badPrefixLastByte[11] = 0xff;
  assert.equal(decodeRecipient32(badPrefixLastByte, 6), null);

  assert.equal(decodeRecipient32(new Uint8Array(32), 6), null);
  assert.equal(decodeRecipient32(new Uint8Array(32), 5), null);
  assert.equal(decodeRecipient32(new Uint8Array(31), 6), null);
  assert.equal(decodeRecipient32(new Uint8Array(33), 5), null);
  assert.equal(decodeRecipient32(validEvm, 99), null);
  assert.equal(decodeRecipient32(validEvm, 27), null);

  const validSol = encodeSolanaRecipient32(USER_SOLANA);
  assert.equal(decodeRecipient32(validSol, 5), USER_SOLANA);
  assert.equal(base58Encode(validSol), USER_SOLANA);
});

test('7. direct-to-user USDC v2 burn extracts USDC and matching user mintRecipientHex', () => {
  const user = Keypair.random().publicKey();
  const client = new ParallaxCctpClient({
    contractId: EXPECTED_CONTRACT_ID,
    networkPassphrase: MAINNET_PASSPHRASE,
  });
  const userEvm32 = encodeEvmRecipient32(USER_EVM_MIXED);
  const op = client.buildBuyStockCrossChainV2Op({
    user,
    amountStroops: 25_0000000n,
    destinationDomain: 6,
    routeMode: 0,
    mintRecipient32: userEvm32,
    deliveryRecipient32: userEvm32,
    ticker: 'USDC',
    minSharesWad: 0n,
    maxFeeStroops: 50000n,
    maxWrapperFeeStroops: 250000n,
    approvalExpirationLedger: 60_000_000,
    deadlineSec: DEADLINE_SEC,
  });

  const result = extractBuyIntentFromStellarEnvelope(
    buildEnvelopeXdr(user, op),
    EXPECTED_CONTRACT_ID
  );

  assert.equal(result.intentVersion, 'v2');
  assert.equal(result.ticker, 'USDC');
  assert.equal(result.destinationDomain, 6);
  assert.equal(result.mintRecipientHex, bytesToHexPrefixed(userEvm32));
  assert.equal(result.deliveryRecipient, USER_EVM_LOWER);
});

test('8. FeeBumpTransaction wrapper unwraps inner buy_stock_cross_chain_v2 invocation', () => {
  const userKp = Keypair.random();
  const sponsorKp = Keypair.random();
  const user = userKp.publicKey();
  const client = new ParallaxCctpClient({
    contractId: EXPECTED_CONTRACT_ID,
    networkPassphrase: MAINNET_PASSPHRASE,
  });
  const mintRecipient32 = encodeEvmRecipient32(BASE_SETTLER_EVM);
  const deliveryRecipient32 = encodeEvmRecipient32(USER_EVM_MIXED);
  const op = client.buildBuyStockCrossChainV2Op({
    user,
    amountStroops: 7_0000000n,
    destinationDomain: 6,
    routeMode: 0,
    mintRecipient32,
    deliveryRecipient32,
    ticker: 'GOOGL',
    minSharesWad: 5n,
    maxFeeStroops: 50000n,
    maxWrapperFeeStroops: 250000n,
    approvalExpirationLedger: 60_000_000,
    deadlineSec: DEADLINE_SEC,
  });

  const innerTx = new TransactionBuilder(new Account(user, '1'), {
    fee: '100',
    networkPassphrase: MAINNET_PASSPHRASE,
  })
    .addOperation(op)
    .setTimeout(60)
    .build();
  innerTx.sign(userKp);

  const feeBump = TransactionBuilder.buildFeeBumpTransaction(
    sponsorKp,
    '200',
    innerTx,
    MAINNET_PASSPHRASE
  );
  feeBump.sign(sponsorKp);

  const result = extractBuyIntentFromStellarEnvelope(
    feeBump.toXDR(),
    EXPECTED_CONTRACT_ID
  );

  assert.equal(result.intentVersion, 'v2');
  assert.equal(result.user, user);
  assert.equal(result.ticker, 'GOOGL');
  assert.equal(result.amountStroops, 7_0000000n);
  assert.equal(result.deliveryRecipient, USER_EVM_LOWER);
});
