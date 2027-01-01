import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRobinhoodBlocked } from '../server/region';

const from = (c?: string) => new Headers(c ? { 'x-vercel-ip-country': c } : {});

test('restricted countries are blocked and others allowed', () => {
  assert.equal(isRobinhoodBlocked(from('US'), true), true);
  assert.equal(isRobinhoodBlocked(from('gb'), true), true);
  assert.equal(isRobinhoodBlocked(from('NG'), true), false);
});

test('unknown country fails closed only in production', () => {
  assert.equal(isRobinhoodBlocked(from(), true), true);
  assert.equal(isRobinhoodBlocked(from(), false), false);
});
