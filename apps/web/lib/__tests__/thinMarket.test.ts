import assert from 'node:assert/strict';
import test from 'node:test';
import { ThinMarketError, refuseThinMarket } from '../server/thinMarket';

const order = { ticker: 'SOUN', venue: 'robinhood', side: 'sell' } as const;

test('a sale that loses most of its value is refused', () => {
  assert.throws(() => refuseThinMarket({ ...order, valueIn: 1.73, valueOut: 0.18 }), (e: Error) => e instanceof ThinMarketError && /about 90%/.test(e.message));
  assert.throws(() => refuseThinMarket({ ...order, side: 'buy', valueIn: 100, valueOut: 89 }), /too few sellers/);
});

test('ordinary slippage and a better price both pass', () => {
  refuseThinMarket({ ...order, valueIn: 13.56, valueOut: 13.41 });
  refuseThinMarket({ ...order, valueIn: 10, valueOut: 12 });
});

test('an unknown value never blocks an order', () => {
  refuseThinMarket({ ...order, valueIn: null, valueOut: 5 });
  refuseThinMarket({ ...order, valueIn: 5, valueOut: null });
  refuseThinMarket({ ...order, valueIn: 0, valueOut: 5 });
});
