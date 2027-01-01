import { NextResponse } from 'next/server';
import {
  ROBINHOOD_CHAIN_SPEC,
  isRobinhoodJurisdictionRestricted,
} from '@parallax/registry';
import {
  fetchRobinhoodAsset,
  fetchRobinhoodAssetsMap,
  fetchRobinhoodCorporateActions,
  fetchRobinhoodPrice,
  normalizeRobinhoodQuote,
} from '@/lib/server/robinhood';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

/**
 * Live Robinhood Chain (4663) Stock Token API proxy & ERC-8056 share-normalizer.
 * Supports `?symbol=NVDA&quoteUsd=50` for single-ticker detail or no symbol for full active catalogue.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const symbol = (searchParams.get('symbol') || '').trim().toUpperCase();
  const quoteUsd = Math.max(1, Number(searchParams.get('quoteUsd') || '50') || 50);
  const country = (req.headers.get('x-vercel-ip-country') || '').trim().toUpperCase() || null;
  const robinhoodEligible = !isRobinhoodJurisdictionRestricted(country);

  if (symbol) {
    const [asset, price, corporateActions] = await Promise.all([
      fetchRobinhoodAsset(symbol),
      fetchRobinhoodPrice(symbol),
      fetchRobinhoodCorporateActions(symbol),
    ]);
    if (!asset) {
      return NextResponse.json(
        { ok: false, error: `No active Robinhood Chain (4663) Stock Token found for ${symbol}.` },
        { status: 404 }
      );
    }
    const mult = Number(asset.currentMultiplier || '1');
    const normalized = normalizeRobinhoodQuote({
      quoteUsd,
      rawAsk: Number(price?.ask ?? 0),
      tokenAsk: price?.tokenAsk ? Number(price.tokenAsk) : undefined,
      multiplier: Number.isFinite(mult) && mult > 0 ? mult : 1,
    });
    return NextResponse.json({
      ok: true,
      chain: ROBINHOOD_CHAIN_SPEC,
      country,
      robinhoodEligible,
      asset,
      price,
      normalizedQuote: normalized,
      corporateActions,
    });
  }

  const assetsMap = await fetchRobinhoodAssetsMap();
  return NextResponse.json({
    ok: true,
    chain: ROBINHOOD_CHAIN_SPEC,
    country,
    robinhoodEligible,
    count: assetsMap.size,
    assets: Array.from(assetsMap.values()),
  });
}
