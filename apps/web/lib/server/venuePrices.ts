import 'server-only';
import {
  ORDER_VENUE_LABELS,
  ROBINHOOD_CHAIN_SPEC,
  baseTokenFor,
  bscTokenFor,
  robinhoodTokenFor,
  venuesFor,
  type OrderVenue,
} from '@parallax/registry';

export interface VenueListing {
  id: OrderVenue;
  label: string;
  symbol: string;
  /** Price of one delivered token in USD, or null when no live price is available. */
  priceUsd: number | null;
}

interface Prices {
  /** `chainId:address` → USD, from LI.FI (Base and BNB Chain). */
  tokens: Map<string, number>;
  logos: Map<string, string>;
  /** Robinhood symbol → USD per token. */
  robinhood: Map<string, number>;
}

const TTL_MS = 60_000;
let cache: { at: number; value: Promise<Prices> } | null = null;

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const key = process.env.LIFI_API_KEY;
    const headers: Record<string, string> = url.startsWith('https://li.quest') && key ? { 'x-lifi-api-key': key } : {};
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(9_000), cache: 'no-store' });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

async function load(): Promise<Prices> {
  const [lifi, rh] = await Promise.all([
    getJson<{ tokens: Record<string, Array<{ address: string; priceUSD?: string; logoURI?: string }>> }>(
      'https://li.quest/v1/tokens?chains=8453,56',
    ),
    getJson<{ quotes?: Array<{ tokenSymbol: string; tokenAsk?: string; ask?: string }> }>(`${ROBINHOOD_CHAIN_SPEC.apiBase}/prices`),
  ]);
  const value: Prices = { tokens: new Map(), logos: new Map(), robinhood: new Map() };
  for (const [chain, list] of Object.entries(lifi?.tokens ?? {})) {
    for (const t of list) {
      const key = `${chain}:${t.address.toLowerCase()}`;
      if (Number(t.priceUSD) > 0) value.tokens.set(key, Number(t.priceUSD));
      if (t.logoURI) value.logos.set(key, t.logoURI);
    }
  }
  for (const q of rh?.quotes ?? []) {
    const price = Number(q.tokenAsk || q.ask);
    if (price > 0) value.robinhood.set(q.tokenSymbol.toUpperCase(), price);
  }
  return value;
}

function prices(): Promise<Prices> {
  if (!cache || Date.now() - cache.at > TTL_MS) cache = { at: Date.now(), value: load() };
  return cache.value;
}

/** Where one stock can be ordered, with each venue's own price. */
export async function venueListings(ticker: string): Promise<VenueListing[]> {
  const p = await prices();
  return venuesFor(ticker).map((id): VenueListing => {
    const label = ORDER_VENUE_LABELS[id];
    if (id === 'solana') return { id, label, symbol: `${ticker}x`, priceUsd: null };
    if (id === 'robinhood') {
      const token = robinhoodTokenFor(ticker)!;
      return { id, label, symbol: token.symbol, priceUsd: p.robinhood.get(token.symbol.toUpperCase()) ?? null };
    }
    const token = id === 'base' ? baseTokenFor(ticker)! : bscTokenFor(ticker, id)!;
    const chain = id === 'base' ? 8453 : 56;
    return { id, label, symbol: token.symbol, priceUsd: p.tokens.get(`${chain}:${token.address.toLowerCase()}`) ?? null };
  });
}

/** A logo for stocks the BNB Chain catalogue has no icon for. */
export async function fallbackLogo(ticker: string): Promise<string | null> {
  const p = await prices();
  const base = baseTokenFor(ticker);
  return base ? (p.logos.get(`8453:${base.address.toLowerCase()}`) ?? null) : null;
}
