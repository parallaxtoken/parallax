import { describe, expect, it } from 'vitest';
import { ORDERABLE_TICKERS, baseTokenFor, orderSymbol, parseOrderSymbol, venuesFor, wrappersFor } from '../src';

describe('orderable stocks', () => {
  it('round-trips every stock and venue through the on-chain order name', () => {
    for (const ticker of ORDERABLE_TICKERS) {
      for (const venue of venuesFor(ticker)) {
        const name = orderSymbol(ticker, venue);
        expect(name).toMatch(/^[A-Z0-9_]{1,32}$/);
        const parsed = parseOrderSymbol(name);
        expect(parsed?.ticker).toBe(ticker);
        if (venue === 'ONDO' || venue === 'XSTOCKS') expect(parsed?.bscIssuer).toBe(venue);
      }
    }
  });

  it('offers every registry wrapper and keeps the Base tokens already in use', () => {
    for (const w of wrappersFor('NVDA')) expect(venuesFor('NVDA')).toContain(w.issuer);
    expect(venuesFor('SPCX')).toEqual(expect.arrayContaining(['base', 'BSTOCKS', 'robinhood']));
    expect(baseTokenFor('SPY')?.symbol).toBe('wtSPYM');
  });

  it('rejects names it does not list', () => {
    for (const bad of ['NOTASTOCK', 'NVDA__NOPE', '', 'USDC', '__ONDO', 'constructor']) expect(parseOrderSymbol(bad)).toBeNull();
  });
});
