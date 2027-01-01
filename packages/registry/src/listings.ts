/**
 * Every stock that can be traded from Stellar, and the network each one settles on.
 * Base and Robinhood tokens come from listings.generated.json (scripts/gen-listings.py);
 * Binance uses the bStocks tokens in the registry.
 */
import generated from './wrappers.generated.json';
import listed from './listings.generated.json';
import { BASE_VERIFIED_STOCKS, SOLANA_VERIFIED_STOCKS } from './cctp';
import { ROBINHOOD_VERIFIED_STOCKS } from './robinhood';

export interface VenueToken {
  symbol: string;
  name: string;
  address: `0x${string}`;
  decimals: number;
}

export interface SolanaVenueToken {
  symbol: string;
  mint: string;
  decimals: number;
}

export type OrderVenue = 'base' | 'solana' | 'robinhood' | 'bsc';

/** In the order they are shown. */
export const ORDER_VENUES: readonly OrderVenue[] = ['base', 'solana', 'robinhood', 'bsc'];

export const ORDER_VENUE_LABELS: Record<OrderVenue, string> = {
  base: 'Base',
  solana: 'Solana',
  robinhood: 'Robinhood',
  bsc: 'Binance',
};

const LISTINGS = listed.listings as unknown as Record<string, { base?: VenueToken; robinhood?: VenueToken }>;
const NO_ROUTE = new Set<string>(listed.bscNoRoute);
const BSTOCKS = (
  generated.wrappers as unknown as Array<{ ticker: string; issuer: string; symbol: string; token: `0x${string}`; decimals: number }>
).filter((w) => w.issuer === 'BSTOCKS');

const pick = <T>(map: Record<string, T>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);

export function baseTokenFor(ticker: string): VenueToken | null {
  const t = ticker.toUpperCase();
  return pick<VenueToken>(BASE_VERIFIED_STOCKS, t) ?? pick(LISTINGS, t)?.base ?? null;
}

export function robinhoodTokenFor(ticker: string): VenueToken | null {
  const t = ticker.toUpperCase();
  return pick<VenueToken>(ROBINHOOD_VERIFIED_STOCKS, t) ?? pick(LISTINGS, t)?.robinhood ?? null;
}

export function bscTokenFor(ticker: string): VenueToken | null {
  const t = ticker.toUpperCase();
  if (NO_ROUTE.has(t)) return null;
  const w = BSTOCKS.find((x) => x.ticker === t);
  return w ? { symbol: w.symbol, name: w.symbol, address: w.token, decimals: w.decimals } : null;
}

export function solanaTokenFor(ticker: string): SolanaVenueToken | null {
  return pick<SolanaVenueToken>(SOLANA_VERIFIED_STOCKS, ticker.toUpperCase()) ?? null;
}

const TOKEN_FOR: Record<OrderVenue, (ticker: string) => unknown> = {
  base: baseTokenFor,
  solana: solanaTokenFor,
  robinhood: robinhoodTokenFor,
  bsc: bscTokenFor,
};

export function venuesFor(ticker: string): OrderVenue[] {
  return ORDER_VENUES.filter((v) => TOKEN_FOR[v](ticker) !== null);
}

/** Registry stocks first (in registry order), then stocks only Base or Robinhood offers. */
export const ORDERABLE_TICKERS: string[] = Array.from(
  new Set([...BSTOCKS.map((w) => w.ticker), ...Object.keys(LISTINGS)]),
).filter((t) => venuesFor(t).length > 0);

/**
 * The name written into the Stellar order. A Soroban symbol allows only letters, digits and `_`,
 * so `BRK.B` is written `BRK_B`.
 */
export function orderSymbol(ticker: string): string {
  return ticker.toUpperCase().replaceAll('.', '_');
}

export function parseOrderSymbol(symbol: string): string | null {
  const ticker = symbol.toUpperCase().replaceAll('_', '.');
  return ORDERABLE_TICKERS.includes(ticker) ? ticker : null;
}
