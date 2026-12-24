import { NextResponse } from 'next/server';
import {
  BASE_VERIFIED_STOCKS,
  FLAGSHIP_STOCK_TICKERS,
  SOLANA_VERIFIED_XSTOCKS,
  type FlagshipStockTicker,
} from '@parallax/registry';
import { independentReference } from '@parallax/independent';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const MAX_DEVIATION_BPS = 250; // 2.5% circuit breaker matching on-chain ParallaxOracle
// On Base, SPY maps to wtSPYM (SPDR Portfolio S&P 500 ~$87/sh) and QQQ maps to wtQQQM (Invesco NASDAQ 100 ~$277/sh),
// which are lower-share-price mini-ETF share classes of the same indices — comparing raw share price against SPY/QQQ
// would produce a false ~88%/55% divergence alert.
const DIFFERENT_SHARE_CLASS_ON_BASE = new Set<FlagshipStockTicker>(['SPY', 'QQQ']);

export interface OracleSourceReading {
  source: string;
  priceUsd: number | null;
  status: 'ok' | 'unavailable';
  detail?: string;
  excludedFromSpread?: boolean;
}

async function readJupiterPrice(ticker: FlagshipStockTicker): Promise<OracleSourceReading> {
  const spec = SOLANA_VERIFIED_XSTOCKS[ticker];
  const jupKey = process.env.JUPITER_API_KEY;
  const headers: Record<string, string> = jupKey ? { 'x-api-key': jupKey } : {};
  try {
    const res = await fetch(
      `https://api.jup.ag/tokens/v2/search?query=${encodeURIComponent(spec.mint)}`,
      { headers, signal: AbortSignal.timeout(7_000), cache: 'no-store' }
    );
    if (!res.ok) return { source: 'Jupiter (Solana xStocks)', priceUsd: null, status: 'unavailable' };
    const arr = (await res.json()) as Array<{ id?: string; usdPrice?: number }>;
    const match = arr.find((x) => x.id === spec.mint) ?? arr[0];
    if (typeof match?.usdPrice === 'number' && match.usdPrice > 0) {
      return {
        source: 'Jupiter (Solana xStocks)',
        priceUsd: Number(match.usdPrice.toFixed(4)),
        status: 'ok',
        detail: spec.symbol,
      };
    }
  } catch {
    /* unavailable */
  }
  return { source: 'Jupiter (Solana xStocks)', priceUsd: null, status: 'unavailable' };
}

async function readBaseKyberPrice(ticker: FlagshipStockTicker): Promise<OracleSourceReading> {
  const spec = BASE_VERIFIED_STOCKS[ticker];
  const isMiniShareClass = DIFFERENT_SHARE_CLASS_ON_BASE.has(ticker);
  const amountInUsd = 100;
  const amountInRaw = String(amountInUsd * 1_000_000);
  try {
    const res = await fetch(
      `https://aggregator-api.kyberswap.com/base/api/v1/routes?tokenIn=${BASE_USDC}&tokenOut=${spec.address}&amountIn=${amountInRaw}`,
      { signal: AbortSignal.timeout(7_000), cache: 'no-store' }
    );
    if (!res.ok) return { source: 'KyberSwap (Base Mainnet)', priceUsd: null, status: 'unavailable' };
    const json = (await res.json()) as {
      code?: number;
      data?: { routeSummary?: { amountOut?: string } };
    };
    const outRaw = Number(json.data?.routeSummary?.amountOut ?? 0);
    if (json.code === 0 && outRaw > 0) {
      const shares = outRaw / 10 ** spec.decimals;
      const impliedUsdPerShare = amountInUsd / shares;
      if (Number.isFinite(impliedUsdPerShare) && impliedUsdPerShare > 0) {
        return {
          source: 'KyberSwap (Base Mainnet)',
          priceUsd: Number(impliedUsdPerShare.toFixed(4)),
          status: 'ok',
          detail: isMiniShareClass
            ? `${spec.symbol} (mini-ETF share class; priced independently on Base)`
            : spec.symbol,
          excludedFromSpread: isMiniShareClass,
        };
      }
    }
  } catch {
    /* unavailable */
  }
  return { source: 'KyberSwap (Base Mainnet)', priceUsd: null, status: 'unavailable' };
}

async function readIndependentEquityPrice(ticker: FlagshipStockTicker): Promise<OracleSourceReading> {
  try {
    const ref = await independentReference(ticker);
    if (ref.ok && ref.usdPerShare) {
      const val = Number(ref.usdPerShare) / 1e18;
      if (Number.isFinite(val) && val > 0) {
        return {
          source: `Independent Equity (${ref.source ?? 'Market'})`,
          priceUsd: Number(val.toFixed(4)),
          status: 'ok',
          detail: ref.asOf ?? undefined,
        };
      }
    }
  } catch {
    /* unavailable */
  }
  return { source: 'Independent Equity (Yahoo/Nasdaq)', priceUsd: null, status: 'unavailable' };
}

/**
 * Multi-Oracle Median Price Guard (mirrors on-chain `ParallaxOracle::guarded_median_price`).
 * Reads 3 independent live feeds, computes the exact median across apples-to-apples share classes,
 * and halts if <2 comparable feeds respond or max-vs-min spread exceeds 250 bps (2.5%).
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const rawTicker = (searchParams.get('ticker') || 'NVDA').trim().toUpperCase();
  if (!(FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(rawTicker)) {
    return NextResponse.json(
      { ok: false, error: `Unsupported ticker "${rawTicker}".` },
      { status: 400 }
    );
  }
  const ticker = rawTicker as FlagshipStockTicker;

  const readings = await Promise.all([
    readJupiterPrice(ticker),
    readBaseKyberPrice(ticker),
    readIndependentEquityPrice(ticker),
  ]);

  const comparable = readings
    .filter(
      (r): r is OracleSourceReading & { priceUsd: number } =>
        r.status === 'ok' && r.priceUsd !== null && !r.excludedFromSpread
    )
    .map((r) => r.priceUsd)
    .sort((a, b) => a - b);

  if (comparable.length < 2) {
    return NextResponse.json({
      ok: true,
      ticker,
      verdict: 'HALT_INSUFFICIENT_SOURCES',
      maxDeviationBps: MAX_DEVIATION_BPS,
      sourcesUsed: comparable.length,
      medianPriceUsd: comparable[0] ?? null,
      spreadBps: null,
      readings,
      checkedAt: new Date().toISOString(),
    });
  }

  const minPrice = comparable[0]!;
  const maxPrice = comparable[comparable.length - 1]!;
  const medianPrice =
    comparable.length % 2 === 1
      ? comparable[Math.floor(comparable.length / 2)]!
      : (comparable[comparable.length / 2 - 1]! + comparable[comparable.length / 2]!) / 2;
  const spreadBps = Math.round(((maxPrice - minPrice) / medianPrice) * 10_000);
  const verdict = spreadBps > MAX_DEVIATION_BPS ? 'HALT_DIVERGENCE' : 'PASS';

  return NextResponse.json({
    ok: true,
    ticker,
    verdict,
    maxDeviationBps: MAX_DEVIATION_BPS,
    sourcesUsed: comparable.length,
    medianPriceUsd: Number(medianPrice.toFixed(4)),
    minPriceUsd: Number(minPrice.toFixed(4)),
    maxPriceUsd: Number(maxPrice.toFixed(4)),
    spreadBps,
    readings,
    checkedAt: new Date().toISOString(),
  });
}
