import assert from 'node:assert/strict';
import { test } from 'node:test';
import { minRawForShares, slippageBpsForFloor } from '../shareFloor';

test('floor rounds up and applies the share multiplier', () => {
  assert.equal(minRawForShares(1_000_000_000_000_000_001n, 8), 100_000_001n);
  assert.equal(minRawForShares(2n * 10n ** 18n, 18, 2n * 10n ** 18n), 10n ** 18n);
});

test('slippage never allows output below the floor', () => {
  assert.equal(slippageBpsForFloor(1000n, 1001n, 300), null);
  assert.equal(slippageBpsForFloor(1000n, 1000n, 300), 0);
  assert.equal(slippageBpsForFloor(1000n, 990n, 300), 100);
  assert.equal(slippageBpsForFloor(1000n, 0n, 300), 300);
});
