/**
 * Every stock a buyer can order from Stellar, and where each one is delivered.
 * Base and Robinhood tokens come from listings.generated.json (scripts/gen-listings.py);
 * bStocks, Ondo and xStocks are the BNB Chain wrappers in the registry.
 */
import generated from './wrappers.generated.json';
import listed from './listings.generated.json';
import { BASE_VERIFIED_STOCKS, SOLANA_VERIFIED_XSTOCKS } from './cctp';
import { ROBINHOOD_VERIFIED_STOCKS } from './robinhood';

export interface VenueToken {
  symbol: string;
  name: string;
  address: `0x${string}`;
  decimals: number;
}

export type BscIssuer = 'BSTOCKS' | 'ONDO' | 'XSTOCKS';
export type OrderVenue = 'base' | 'robinhood' | 'solana' | BscIssuer;

export const ORDER_VENUE_LABELS: Record<OrderVenue, string> = {
  base: 'Base',
  BSTOCKS: 'bStocks',
  ONDO: 'Ondo',
  XSTOCKS: 'xStocks',
  robinhood: 'Robinhood',
  solana: 'Solana',
};

const LISTINGS = listed.listings as unknown as Record<string, { base?: VenueToken; robinhood?: VenueToken }>;
const NO_ROUTE = new Set<string>(listed.bscNoRoute);
const BSC_WRAPPERS = generated.wrappers as unknown as Array<{ ticker: string; issuer: BscIssuer; symbol: string; token: `0x${string}`; decimals: number }>;

/** Registry stocks first (in registry order), then stocks only Base or Robinhood offers. */
export const ORDERABLE_TICKERS: string[] = Array.from(new Set([...BSC_WRAPPERS.map((w) => w.ticker), ...Object.keys(LISTINGS)]));

const pick = <T>(map: Record<string, T>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);

export function baseTokenFor(ticker: string): VenueToken | null {
  const t = ticker.toUpperCase();
  return pick<VenueToken>(BASE_VERIFIED_STOCKS, t) ?? pick(LISTINGS, t)?.base ?? null;
}

export function robinhoodTokenFor(ticker: string): VenueToken | null {
  const t = ticker.toUpperCase();
  return pick<VenueToken>(ROBINHOOD_VERIFIED_STOCKS, t) ?? pick(LISTINGS, t)?.robinhood ?? null;
}

export function bscTokenFor(ticker: string, issuer: BscIssuer): VenueToken | null {
  const t = ticker.toUpperCase();
  if (NO_ROUTE.has(`${t}:${issuer}`)) return null;
  const w = BSC_WRAPPERS.find((x) => x.ticker === t && x.issuer === issuer);
  return w ? { symbol: w.symbol, name: w.symbol, address: w.token, decimals: w.decimals } : null;
}

export function venuesFor(ticker: string): OrderVenue[] {
  const venues: OrderVenue[] = [];
  if (baseTokenFor(ticker)) venues.push('base');
  for (const issuer of ['BSTOCKS', 'ONDO', 'XSTOCKS'] as const) if (bscTokenFor(ticker, issuer)) venues.push(issuer);
  if (robinhoodTokenFor(ticker)) venues.push('robinhood');
  if (Object.hasOwn(SOLANA_VERIFIED_XSTOCKS, ticker.toUpperCase())) venues.push('solana');
  return venues;
}

/**
 * The name written into the Stellar order. A Soroban symbol allows only letters, digits and `_`,
 * so `BRK.B` is written `BRK_B`, and an issuer other than bStocks is added as `__ONDO` / `__XSTOCKS`.
 */
export function orderSymbol(ticker: string, venue: OrderVenue): string {
  const base = ticker.toUpperCase().replaceAll('.', '_');
  return venue === 'ONDO' || venue === 'XSTOCKS' ? `${base}__${venue}` : base;
}

export function parseOrderSymbol(symbol: string): { ticker: string; bscIssuer: BscIssuer } | null {
  const match = /^([A-Z0-9]+(?:_[A-Z0-9]+)?)(?:__(ONDO|XSTOCKS))?$/.exec(symbol.toUpperCase());
  if (!match) return null;
  const ticker = match[1]!.replaceAll('_', '.');
  if (!ORDERABLE_TICKERS.includes(ticker)) return null;
  return { ticker, bscIssuer: (match[2] as BscIssuer | undefined) ?? 'BSTOCKS' };
}
