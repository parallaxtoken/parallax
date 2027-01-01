import { describe, expect, it } from 'vitest';
import {
  ORDERABLE_TICKERS,
  ORDER_VENUES,
  baseTokenFor,
  bscTokenFor,
  orderSymbol,
  parseOrderSymbol,
  solanaTokenFor,
  venuesFor,
  wrappersFor,
} from '../src';

describe('orderable stocks', () => {
  it('round-trips every stock through the on-chain order name', () => {
    for (const ticker of ORDERABLE_TICKERS) {
      const name = orderSymbol(ticker);
      expect(name).toMatch(/^[A-Z0-9_]{1,32}$/);
      expect(parseOrderSymbol(name)).toBe(ticker);
    }
  });

  it('lists only Base, Solana, Robinhood and Binance, and every stock has at least one', () => {
    expect(ORDER_VENUES).toEqual(['base', 'solana', 'robinhood', 'bsc']);
    for (const ticker of ORDERABLE_TICKERS) expect(venuesFor(ticker).length, ticker).toBeGreaterThan(0);
    expect(venuesFor('NVDA')).toEqual(['base', 'solana', 'robinhood', 'bsc']);
    expect(venuesFor('SPCX')).toEqual(expect.arrayContaining(['base', 'robinhood']));
  });

  it('delivers bStocks on Binance and keeps the Base tokens already in use', () => {
    expect(bscTokenFor('NVDA')?.address).toBe(wrappersFor('NVDA').find((w) => w.issuer === 'BSTOCKS')!.token);
    expect(baseTokenFor('SPY')?.symbol).toBe('wtSPYM');
    expect(solanaTokenFor('NVDA')?.decimals).toBe(8);
  });

  it('rejects names it does not list', () => {
    for (const bad of ['NOTASTOCK', 'NVDA__ONDO', 'NVDA__XSTOCKS', '', 'USDC', 'constructor']) expect(parseOrderSymbol(bad), bad).toBeNull();
  });
});
