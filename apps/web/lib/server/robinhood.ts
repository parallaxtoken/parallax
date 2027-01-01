import 'server-only';
import { ROBINHOOD_CHAIN_SPEC } from '@parallax/registry';

export interface RobinhoodDeployment {
  contractAddress: `0x${string}`;
  chainId: number;
  networkName?: string;
  transporterEnabled?: boolean;
  replicatorEnabled?: boolean;
}

export interface RobinhoodTradingCapabilities {
  fractionalTradability?: string | null;
  allDayTradability?: string | null;
  extendedHoursFractionalTradability?: boolean | null;
}

export interface RobinhoodAsset {
  id: string;
  tokenSymbol: string;
  tokenName: string;
  deployments: RobinhoodDeployment[];
  currentMultiplier: string;
  pendingMultiplier: string;
  pendingMultiplierEffectiveTime?: string;
  logoUrl?: string;
  tradingCapabilities?: RobinhoodTradingCapabilities | null;
  status: string;
}

export interface RobinhoodPriceQuote {
  tokenSymbol: string;
  deployments: RobinhoodDeployment[];
  /** Raw underlying-equity bid (NOT multiplier-adjusted). */
  bid: string;
  /** Raw underlying-equity ask (NOT multiplier-adjusted). */
  ask: string;
  /** Token-denominated bid (already multiplier-adjusted, if returned by API). */
  tokenBid?: string;
  /** Token-denominated ask (already multiplier-adjusted, if returned by API). */
  tokenAsk?: string;
  currency: string;
  dailyTradingVolume: string;
  isTradingHalt: boolean;
  generatedAt: string;
  dailyHigh?: string;
  dailyLow?: string;
  mintBurnTokenVolume?: string;
  mintBurnUsdVolume?: string;
}

export interface RobinhoodCorporateAction {
  id: string;
  type: string;
  status: string;
  processDate?: { year: number; month: number; day: number } | null;
  tokenSymbol: string;
  deployments?: RobinhoodDeployment[];
  details?: Record<string, Record<string, string>>;
}

interface CacheEntry<T> {
  at: number;
  value: T;
}

const cache = new Map<string, CacheEntry<unknown>>();

async function cachedFetch<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) {
    return hit.value as T;
  }
  const value = await loader();
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** All active Stock Tokens on Robinhood Chain (4663) from `GET /rhj/assets`. Empty when it cannot be read. */
async function loadAssets(caching: RequestInit): Promise<Map<string, RobinhoodAsset>> {
  const map = new Map<string, RobinhoodAsset>();
  try {
    const res = await fetch(`${ROBINHOOD_CHAIN_SPEC.apiBase}/assets`, { signal: AbortSignal.timeout(8_000), ...caching });
    if (!res.ok) return map;
    const json = (await res.json()) as { assets?: RobinhoodAsset[] };
    for (const asset of json.assets ?? []) {
      if (asset.status !== 'ASSET_STATUS_ACTIVE') continue;
      if (!asset.deployments?.some((d) => d.chainId === ROBINHOOD_CHAIN_SPEC.id)) continue;
      map.set(asset.tokenSymbol.toUpperCase(), asset);
    }
  } catch {
    /* an empty map: callers fall back to what the registry knows */
  }
  return map;
}

/** For prices and orders: at most 60s old, which respects Robinhood's rate limits. */
export async function fetchRobinhoodAssetsMap(): Promise<Map<string, RobinhoodAsset>> {
  return cachedFetch('rhj:assets:map', 60_000, () => loadAssets({ cache: 'no-store' }));
}

/** For names on saved pages, which Next.js cannot refresh if they read anything marked `no-store`. Never for orders. */
export async function fetchRobinhoodAssetsForPage(): Promise<Map<string, RobinhoodAsset>> {
  return loadAssets({ next: { revalidate: 300 } });
}

export async function fetchRobinhoodAsset(symbol: string): Promise<RobinhoodAsset | null> {
  const map = await fetchRobinhoodAssetsMap();
  return map.get(symbol.toUpperCase()) ?? null;
}

/**
 * Fetches live raw & token bid/ask quote for a single symbol (`GET /rhj/prices/{symbol}`).
 * Cached for 15s (exact match to Robinhood's documented 15s endpoint cache window).
 */
export async function fetchRobinhoodPrice(symbol: string): Promise<RobinhoodPriceQuote | null> {
  const sym = symbol.toUpperCase();
  return cachedFetch(`rhj:price:${sym}`, 15_000, async () => {
    try {
      const res = await fetch(
        `${ROBINHOOD_CHAIN_SPEC.apiBase}/prices/${encodeURIComponent(sym)}`,
        { signal: AbortSignal.timeout(6_000), cache: 'no-store' }
      );
      if (!res.ok) return null;
      const json = (await res.json()) as { quotes?: RobinhoodPriceQuote[] };
      return json.quotes?.find((q) => q.tokenSymbol.toUpperCase() === sym) ?? json.quotes?.[0] ?? null;
    } catch {
      return null;
    }
  });
}

/** Market price of one share in dollars, whichever network its token is on. Null when Robinhood does not quote it. */
export async function marketShareUsd(ticker: string): Promise<number | null> {
  const q = await fetchRobinhoodPrice(ticker);
  if (q?.tokenSymbol?.toUpperCase() !== ticker.toUpperCase()) return null;
  const mid = (Number(q.bid) + Number(q.ask)) / 2;
  return Number(q.bid) > 0 && Number.isFinite(mid) ? mid : null;
}

/**
 * Fetches processed corporate actions (`GET /rhj/corporate-actions`, cached 1 hour per RHJ docs).
 */
export async function fetchRobinhoodCorporateActions(
  symbol?: string
): Promise<RobinhoodCorporateAction[]> {
  const all = await cachedFetch('rhj:corp-actions', 3_600_000, async () => {
    try {
      const res = await fetch(`${ROBINHOOD_CHAIN_SPEC.apiBase}/corporate-actions`, {
        signal: AbortSignal.timeout(8_000),
        cache: 'no-store',
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { corpActions?: RobinhoodCorporateAction[] };
      return json.corpActions ?? [];
    } catch {
      return [];
    }
  });
  if (!symbol) return all;
  const sym = symbol.toUpperCase();
  return all.filter((a) => a.tokenSymbol?.toUpperCase() === sym).slice(0, 5);
}

/**
 * Pure ERC-8056 price normalization (zero double-counting of `uiMultiplier()`):
 * - `/rhj/prices/{symbol}` returns raw underlying equity `ask` AND (optionally) `tokenAsk`.
 * - `tokenPriceUsd = tokenAsk || rawAsk * multiplier`.
 * - `underlyingSharesForUsd = (usdAmount / tokenPriceUsd) * multiplier = usdAmount / rawAsk`.
 */
export function normalizeRobinhoodQuote(params: {
  quoteUsd: number;
  rawAsk: number;
  tokenAsk?: number;
  multiplier: number;
}): {
  tokenPriceUsd: number;
  usdPerShare: number;
  rawTokensOut: number;
  underlyingSharesOut: number;
} | null {
  const { quoteUsd, rawAsk, tokenAsk, multiplier } = params;
  if (
    !Number.isFinite(quoteUsd) ||
    quoteUsd <= 0 ||
    !Number.isFinite(multiplier) ||
    multiplier <= 0
  ) {
    return null;
  }
  const effectiveTokenPrice =
    tokenAsk && Number.isFinite(tokenAsk) && tokenAsk > 0
      ? tokenAsk
      : rawAsk > 0 && Number.isFinite(rawAsk)
        ? rawAsk * multiplier
        : 0;
  if (effectiveTokenPrice <= 0) return null;

  const rawTokensOut = quoteUsd / effectiveTokenPrice;
  const underlyingSharesOut = rawTokensOut * multiplier;
  const usdPerShare = quoteUsd / underlyingSharesOut;
  return {
    tokenPriceUsd: effectiveTokenPrice,
    usdPerShare,
    rawTokensOut,
    underlyingSharesOut,
  };
}
