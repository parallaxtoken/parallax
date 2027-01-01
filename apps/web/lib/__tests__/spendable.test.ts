import test from 'node:test';
import assert from 'node:assert/strict';
import { portionOf, spendableXlm, toStroops } from '../spendable';

const account = (balance: string, extra = {}) => ({ balances: [{ asset_type: 'native', balance }], ...extra });

test('XLM that can be spent leaves the account reserve and fees behind', () => {
  // 2 base entries + 3 trustlines = 2.5 XLM locked, 0.5 XLM for fees.
  assert.equal(portionOf(spendableXlm(account('20.0000000', { subentry_count: 3 })), 100), '17');
  assert.equal(portionOf(spendableXlm(account('20.0000000', { subentry_count: 3 })), 50), '8.5');
  assert.equal(portionOf(spendableXlm(account('20.0000000', { subentry_count: 3, num_sponsored: 3 })), 100), '18.5');
});

test('XLM promised to open offers cannot be spent', () => {
  const a = { balances: [{ asset_type: 'native', balance: '20.0000000', selling_liabilities: '10.0000000' }] };
  assert.equal(portionOf(spendableXlm(a), 100), '8.5');
});

test('an account at or under its reserve has nothing to spend', () => {
  assert.equal(spendableXlm(account('1.2000000')), 0n);
  assert.equal(spendableXlm({}), 0n);
});

test('a portion is exact and never more than the balance', () => {
  assert.equal(portionOf(toStroops('12.3456789'), 100), '12.345678');
  assert.equal(portionOf(toStroops('0.0000019'), 100), '0.000001');
  assert.equal(portionOf(toStroops('7.0000000'), 50), '3.5');
  assert.equal(portionOf(0n, 100), '0');
});
