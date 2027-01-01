import { kyberRoute } from '@/lib/server/kyber';
import { PriceBusyError, lifiQuote } from '@/lib/server/lifi';
import { refuseThinMarket } from '@/lib/server/thinMarket';
import { gasTopUpMicro, robinhoodEthBalance } from '@/lib/server/gasTopUp';
import { NextResponse } from 'next/server';
import {
  BASE_VERIFIED_STOCKS,
  CCTP_DOMAIN,
  DESTINATION_NETWORKS,
  FLAGSHIP_STOCK_TICKERS,
  ROBINHOOD_VERIFIED_STOCKS,
  SOLANA_USDC_MINT,
  SOLANA_VERIFIED_STOCKS,
  STELLAR_MAINNET_CCTP,
  computeCrossChainStockQuote,
  ORDER_VENUE_LABELS,
  baseTokenFor,
  bscTokenFor,
  robinhoodTokenFor,
  venuesFor,
  type OrderVenue,
  type VenueToken,
  wrappersFor,
  type DestinationNetworkId,
  type FlagshipStockTicker,
} from '@parallax/registry';
import { acquireIrisBudget } from '@/lib/server/iris';
import { fetchRobinhoodAsset, fetchRobinhoodPrice, marketShareUsd } from '@/lib/server/robinhood';
import { estimateAquariusXlmToUsdc } from '@parallaxtoken/stellar-sdk';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

// Pyth Hermes live XLM/USD feed ID (Crypto.XLM/USD) — 100% free, no API key, no geoblock
const PYTH_XLM_USD_ID = '0xb7a8eba68a997cd0210c2e1e4ee811ad2d174b3611c22d9ebf16f4cb7e9ba850';
const BASE_USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const QUOTE_PREVIEW_EVM = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

interface LiveJupiterStockData {
  usdPrice: number;
  liquidityUsd: number;
  holderCount: number;
  mint: string;
  symbol: string;
  name: string;
  isVerified: boolean;
}

interface LiveBaseKyberQuote {
  symbol: string;
  tokenAddress: string;
  outShares: number;
  impliedUsdPerShare: number;
  routerAddress: string;
}

async function fetchLiveJupiterStock(ticker: FlagshipStockTicker): Promise<LiveJupiterStockData | null> {
  const spec = SOLANA_VERIFIED_STOCKS[ticker];
  const jupKey = process.env.JUPITER_API_KEY;
  const headers: Record<string, string> = jupKey ? { 'x-api-key': jupKey } : {};

  try {
    const res = await fetch(
      `https://api.jup.ag/tokens/v2/search?query=${encodeURIComponent(spec.mint)}`,
      { headers, signal: AbortSignal.timeout(8_000), cache: 'no-store' }
    );
    if (!res.ok) return null;
    const arr = (await res.json()) as Array<{
      id?: string;
      symbol?: string;
      name?: string;
      usdPrice?: number;
      liquidity?: number;
      holderCount?: number;
      isVerified?: boolean;
    }>;
    const match = arr.find((x) => x.id === spec.mint) ?? arr[0];
    if (!match || typeof match.usdPrice !== 'number' || match.usdPrice <= 0) return null;
    return {
      usdPrice: match.usdPrice,
      liquidityUsd: Number(match.liquidity ?? 0),
      holderCount: Number(match.holderCount ?? 0),
      mint: spec.mint,
      symbol: match.symbol || spec.symbol,
      name: match.name || spec.name,
      isVerified: Boolean(match.isVerified),
    };
  } catch {
    return null;
  }
}

async function fetchLiveBaseKyberQuote(
  ticker: FlagshipStockTicker,
  netUsdcAmount: number
): Promise<LiveBaseKyberQuote | null> {
  const spec = BASE_VERIFIED_STOCKS[ticker];
  const quoteUsdc = netUsdcAmount >= 0.5 ? netUsdcAmount : 10;
  const rawUsdc = Math.floor(quoteUsdc * 1_000_000);
  if (rawUsdc <= 0) return null;

  try {
    const res = await fetch(
      `https://aggregator-api.kyberswap.com/base/api/v1/routes?tokenIn=${BASE_USDC_ADDRESS}&tokenOut=${spec.address}&amountIn=${rawUsdc}`,
      { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      code?: number;
      data?: { routerAddress?: string; routeSummary?: { amountOut?: string } };
    };
    const outRaw = Number(json.data?.routeSummary?.amountOut ?? 0);
    if (json.code !== 0 || outRaw <= 0) return null;
    const rawShares = outRaw / 10 ** spec.decimals;
    const impliedUsdPerShare = quoteUsdc / rawShares;
    if (!Number.isFinite(impliedUsdPerShare) || impliedUsdPerShare <= 0) return null;
    const scaledShares = netUsdcAmount >= 0.5 ? rawShares : netUsdcAmount / impliedUsdPerShare;
    return {
      symbol: spec.symbol,
      tokenAddress: spec.address,
      outShares: scaledShares,
      impliedUsdPerShare,
      routerAddress: json.data?.routerAddress ?? '',
    };
  } catch {
    return null;
  }
}

async function fetchLiveJupiterSwapQuote(
  ticker: FlagshipStockTicker,
  netUsdcAmount: number
): Promise<{ outShares: number; priceImpactPct: number } | null> {
  if (netUsdcAmount < 1) return null;
  const spec = SOLANA_VERIFIED_STOCKS[ticker];
  const jupKey = process.env.JUPITER_API_KEY;
  const headers: Record<string, string> = jupKey ? { 'x-api-key': jupKey } : {};
  const rawUsdc = Math.floor(netUsdcAmount * 1_000_000); // 6-dec Solana USDC

  try {
    const url = `https://api.jup.ag/swap/v1/quote?inputMint=${SOLANA_USDC_MINT}&outputMint=${spec.mint}&amount=${rawUsdc}&slippageBps=50`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(8_000), cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as { outAmount?: string; priceImpactPct?: string };
    if (!data.outAmount) return null;
    return {
      outShares: Number(data.outAmount) / 10 ** spec.decimals,
      priceImpactPct: Number(data.priceImpactPct ?? 0) * 100,
    };
  } catch {
    return null;
  }
}

async function fetchLiveXlmUsd(): Promise<{ price: number; source: string } | null> {
  // 1. Primary: Live Mainnet Aquarius XLM/USDC Soroban pool (`estimate_swap(0, 1, 100 XLM)`)
  const mainnetRpc =
    process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet' && process.env.NEXT_PUBLIC_STELLAR_RPC_URL
      ? process.env.NEXT_PUBLIC_STELLAR_RPC_URL
      : 'https://mainnet.sorobanrpc.com';
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const outStroops = await Promise.race([
      estimateAquariusXlmToUsdc({
        rpcUrl: mainnetRpc,
        xlmStroops: 100_0000000n,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Aquarius quote timeout')), 4_000);
      }),
    ]);
    const price = Number(outStroops) / 1e7 / 100;
    if (Number.isFinite(price) && price > 0) {
      return { price, source: 'aquarius-soroban' };
    }
  } catch {
    /* fallback below */
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }

  // 2. Fallback: Stellar Mainnet Horizon SDEX live orderbook rate (100 XLM -> Circle USDC)
  try {
    const res = await fetch(
      'https://horizon.stellar.org/paths/strict-send?source_asset_type=native&source_amount=100&destination_assets=USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
      { signal: AbortSignal.timeout(5_000), cache: 'no-store' }
    );
    if (res.ok) {
      const json = (await res.json()) as {
        _embedded?: { records?: Array<{ destination_amount?: string }> };
      };
      const outUsdc = Number(json._embedded?.records?.[0]?.destination_amount ?? 0);
      if (outUsdc > 0 && Number.isFinite(outUsdc)) {
        return { price: outUsdc / 100, source: 'stellar-sdex' };
      }
    }
  } catch {
    /* fallback below */
  }

  // 3. Fallback: Pyth Hermes live XLM/USD
  try {
    const res = await fetch(
      `https://hermes.pyth.network/v2/updates/price/latest?ids[]=${PYTH_XLM_USD_ID}`,
      { signal: AbortSignal.timeout(6_000), cache: 'no-store' }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        parsed?: Array<{ price?: { price?: string; expo?: number } }>;
      };
      const p = data.parsed?.[0]?.price;
      if (p?.price && typeof p.expo === 'number') {
        const val = Number(p.price) * 10 ** p.expo;
        if (val > 0 && Number.isFinite(val)) return { price: val, source: 'pyth-hermes' };
      }
    }
  } catch {
    /* fallback below */
  }

  // 4. Fallback: CoinGecko
  try {
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=usd',
      { signal: AbortSignal.timeout(6_000), cache: 'no-store' }
    );
    if (res.ok) {
      const data = (await res.json()) as { stellar?: { usd?: number } };
      if (data.stellar?.usd && data.stellar.usd > 0) {
        return { price: data.stellar.usd, source: 'coingecko' };
      }
    }
  } catch {
    /* fail closed */
  }
  return null;
}

async function fetchLiveLifiBscQuote(
  ticker: FlagshipStockTicker,
  netUsdcAmount: number
): Promise<{
  tool: string;
  symbol: string;
  tokenAddress: string;
  outShares: number;
  executionDurationSec: number;
  toAmountUsd: number | null;
} | null> {
  if (netUsdcAmount < 1) return null;
  const bstock = wrappersFor(ticker).find((w) => w.issuer === 'BSTOCKS');
  if (!bstock) return null;
  const lifiKey = process.env.LIFI_API_KEY;
  const headers: Record<string, string> = lifiKey ? { 'x-lifi-api-key': lifiKey } : {};
  const fromAmount = Math.floor(netUsdcAmount * 1_000_000); // 6-dec Base USDC

  try {
    const url =
      `https://li.quest/v1/quote?fromChain=8453&toChain=56` +
      `&fromToken=${BASE_USDC_ADDRESS}&toToken=${bstock.token}` +
      `&fromAmount=${fromAmount}&fromAddress=${QUOTE_PREVIEW_EVM}`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(9_000), cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      tool?: string;
      estimate?: { toAmount?: string; executionDuration?: number; toAmountUSD?: string };
    };
    const toRaw = data.estimate?.toAmount;
    if (!toRaw) return null;
    return {
      tool: data.tool || 'lifi',
      symbol: bstock.symbol,
      tokenAddress: bstock.token,
      outShares: Number(toRaw) / 10 ** bstock.decimals,
      executionDurationSec: Number(data.estimate?.executionDuration ?? 15),
      toAmountUsd: data.estimate?.toAmountUSD ? Number(data.estimate.toAmountUSD) : null,
    };
  } catch {
    return null;
  }
}

async function fetchLiveLifiRobinhoodQuote(
  ticker: FlagshipStockTicker,
  netUsdcAmount: number
): Promise<{
  tool: string;
  symbol: string;
  tokenAddress: string;
  rawTokensOut: number;
  uiMultiplier: number;
  outShares: number;
  executionDurationSec: number;
  isTradingHalt: boolean;
} | null> {
  if (netUsdcAmount < 1) return null;
  const spec = ROBINHOOD_VERIFIED_STOCKS[ticker];
  if (!spec) return null;
  const lifiKey = process.env.LIFI_API_KEY;
  const headers: Record<string, string> = lifiKey ? { 'x-lifi-api-key': lifiKey } : {};
  const fromAmount = Math.floor(netUsdcAmount * 1_000_000);

  try {
    const [lifiRes, rhAsset, rhPrice] = await Promise.all([
      fetch(
        `https://li.quest/v1/quote?fromChain=8453&toChain=4663` +
          `&fromToken=${BASE_USDC_ADDRESS}&toToken=${spec.address}` +
          `&fromAmount=${fromAmount}&fromAddress=${QUOTE_PREVIEW_EVM}&slippage=0.03`,
        { headers, signal: AbortSignal.timeout(9_000), cache: 'no-store' }
      ),
      fetchRobinhoodAsset(ticker),
      fetchRobinhoodPrice(ticker),
    ]);
    if (!lifiRes.ok) return null;
    const data = (await lifiRes.json()) as {
      tool?: string;
      estimate?: { toAmount?: string; executionDuration?: number };
    };
    const toRaw = data.estimate?.toAmount;
    if (!toRaw) return null;
    const rawTokensOut = Number(toRaw) / 10 ** spec.decimals;
    const multNum = Number(rhAsset?.currentMultiplier ?? '1');
    const uiMultiplier = Number.isFinite(multNum) && multNum > 0 ? multNum : 1;
    // ERC-8056: underlying shares = raw token amount * uiMultiplier
    const outShares = rawTokensOut * uiMultiplier;
    return {
      tool: data.tool || 'lifiIntents',
      symbol: spec.symbol,
      tokenAddress: spec.address,
      rawTokensOut,
      uiMultiplier,
      outShares,
      executionDurationSec: Number(data.estimate?.executionDuration ?? 6),
      isTradingHalt: Boolean(rhPrice?.isTradingHalt),
    };
  } catch {
    return null;
  }
}

async function fetchLiveIrisForwardFeeUsd(destDomain: number): Promise<number | null> {
  const slot = await acquireIrisBudget(1);
  if (!slot.allowed) return null;
  try {
    const url = `${STELLAR_MAINNET_CCTP.irisApiBase}/v2/burn/USDC/fees/${CCTP_DOMAIN.stellar}/${destDomain}?forward=true`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6_000), cache: 'no-store' });
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ forwardFee?: { high?: number } }>;
    const high = rows?.[0]?.forwardFee?.high;
    if (typeof high === 'number' && high > 0) {
      // +20% maxFee headroom so Circle gas spikes never stall forwarding (unused cap is refunded automatically)
      return Math.ceil((high / 1_000_000) * 1.2 * 1000) / 1000;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * 100% Honest Live Market Quote Route:
 * - Zero hardcoded or synthetic stock prices.
 * - Reads live Base Mainnet stock output from KyberSwap (so wtSPYM/wtQQQM & all 9 Base tokens
 *   have exact Base share counts and safe min_shares_wad floors, even if Jupiter hiccups).
 * - Reads live verified Solana Mainnet stock prices & swap output from Jupiter API.
 * - Reads live XLM/USD price from Pyth Hermes & Circle CCTP V2 fees from Circle Iris.
 */
/** One live quote from the venue that would deliver: the same route the settler buys through. */
async function fetchVenueOut(
  ticker: string,
  venue: Exclude<OrderVenue, 'solana'>,
  netUsdc: number,
): Promise<{ outShares: number; isTradingHalt: boolean } | null> {
  const token: VenueToken | null =
    venue === 'base' ? baseTokenFor(ticker) : venue === 'robinhood' ? robinhoodTokenFor(ticker) : bscTokenFor(ticker);
  if (!token) return null;
  const amount = Math.floor(netUsdc * 1_000_000);
  try {
    if (venue === 'base') {
      const route = await kyberRoute('base', BASE_USDC_ADDRESS, token.address, BigInt(amount)).catch((e) => {
        if (e instanceof PriceBusyError) return null;
        throw e;
      });
      const direct = route
        ? route.amountOut
        : (
            await lifiQuote<{ estimate?: { toAmount?: string } }>({
              fromChain: '8453',
              toChain: '8453',
              fromToken: BASE_USDC_ADDRESS,
              toToken: token.address,
              fromAmount: String(amount),
              fromAddress: QUOTE_PREVIEW_EVM,
              slippage: '0.03',
              skipSimulation: 'true',
            })
          )?.estimate?.toAmount;
      const out = Number(direct ?? 0) / 10 ** token.decimals;
      return out > 0 ? { outShares: out, isTradingHalt: false } : null;
    }
    const data = await lifiQuote<{ estimate?: { toAmount?: string } }>({
      fromChain: '8453',
      toChain: venue === 'robinhood' ? '4663' : '56',
      fromToken: BASE_USDC_ADDRESS,
      toToken: token.address,
      fromAmount: String(amount),
      fromAddress: QUOTE_PREVIEW_EVM,
      slippage: '0.03',
    });
    if (!data) return null;
    const raw = Number(data.estimate?.toAmount ?? 0) / 10 ** token.decimals;
    if (!(raw > 0)) return null;
    if (venue !== 'robinhood') return { outShares: raw, isTradingHalt: false };
    // ERC-8056 Stock Tokens: shares = raw tokens x uiMultiplier.
    const [asset, price] = await Promise.all([fetchRobinhoodAsset(ticker), fetchRobinhoodPrice(ticker)]);
    const multiplier = Number(asset?.currentMultiplier ?? 1);
    return multiplier > 0 ? { outShares: raw * multiplier, isTradingHalt: Boolean(price?.isTradingHalt) } : null;
  } catch (e) {
    if (e instanceof PriceBusyError) throw e;
    return null;
  }
}

async function venueQuoteResponse(
  ticker: string,
  venue: Exclude<OrderVenue, 'solana'>,
  payAsset: 'XLM' | 'USDC',
  payAmount: number,
  slippageBps: number,
  recipient: string | null,
) {
  const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status });
  if (!venuesFor(ticker).includes(venue)) return fail(400, `${ticker} is not listed on ${ORDER_VENUE_LABELS[venue]}.`);

  const [xlmLive, irisFee] = await Promise.all([fetchLiveXlmUsd(), fetchLiveIrisForwardFeeUsd(CCTP_DOMAIN.base)]);
  if (payAsset === 'XLM' && !xlmLive) return fail(503, 'Live XLM price is unavailable. Try again shortly.');

  const networkId: DestinationNetworkId = venue;
  const q = computeCrossChainStockQuote({
    networkId,
    ticker,
    payAsset,
    payAmount,
    xlmPriceUsd: xlmLive?.price ?? 0,
    stockPriceUsd: 0,
    slippageBps,
  });
  if (irisFee !== null) {
    q.forwardFeeUsd = irisFee;
    q.totalFeeUsd = Math.max(q.totalFeeUsd, irisFee);
    q.wrapperFeeUsd = Math.max(0, q.totalFeeUsd - irisFee);
    q.netUsdcBridged = Math.max(0, q.usdcEquivalent - q.totalFeeUsd);
  }
  if (q.netUsdcBridged < 1) return fail(400, 'Enter at least $2.');

  // A Robinhood wallet without ETH gets a little of it out of the order, as the settler does on delivery.
  const gasTopUpUsd =
    venue === 'robinhood'
      ? Number(
          gasTopUpMicro(
            BigInt(Math.floor(q.netUsdcBridged * 1_000_000)),
            recipient && /^0x[0-9a-f]{40}$/i.test(recipient) ? await robinhoodEthBalance(recipient) : null,
          ),
        ) / 1_000_000
      : 0;
  const stockUsd = q.netUsdcBridged - gasTopUpUsd;

  let live: Awaited<ReturnType<typeof fetchVenueOut>>;
  try {
    live = await fetchVenueOut(ticker, venue, stockUsd);
  } catch (e) {
    return fail(429, e instanceof Error ? e.message : 'Live prices are unavailable. Try again shortly.');
  }
  if (!live) return fail(503, `No route for ${ticker} on ${ORDER_VENUE_LABELS[venue]} right now.`);
  const shareUsd = await marketShareUsd(ticker);
  try {
    refuseThinMarket({ ticker, venue, side: 'buy', valueIn: stockUsd, valueOut: shareUsd ? live.outShares * shareUsd : null });
  } catch (e) {
    return fail(422, (e as Error).message);
  }

  // Extra buffer on XLM pay so minor SDEX price movement doesn't cause a false refund.
  const floorBps = payAsset === 'XLM' ? Math.max(slippageBps, 350) : slippageBps;
  q.estimatedRealShares = live.outShares;
  q.recommendedMinShares = live.outShares * (1 - floorBps / 10_000);
  q.referenceSharePriceUsd = stockUsd / live.outShares;
  return NextResponse.json({
    ok: true,
    mode: process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet' ? 'mainnet' : 'testnet',
    ticker,
    venue,
    payAsset,
    payAmount,
    xlmPriceUsd: xlmLive?.price ?? 0,
    xlmPriceSource: xlmLive?.source ?? 'unused',
    stockPriceUsd: q.referenceSharePriceUsd,
    gasTopUpUsd,
    liveRobinhoodMarket: venue === 'robinhood' ? { isTradingHalt: live.isTradingHalt } : null,
    quotes: [q],
  });
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const rawTicker = (searchParams.get('ticker') || 'NVDA').toUpperCase();
  const venue = searchParams.get('venue');
  if (venue && venue !== 'solana') {
    return venueQuoteResponse(
      rawTicker,
      venue as Exclude<OrderVenue, 'solana'>,
      (searchParams.get('payAsset') || 'USDC').toUpperCase() === 'XLM' ? 'XLM' : 'USDC',
      Math.max(0, Number(searchParams.get('amount') || '100') || 0),
      Math.min(1000, Math.max(25, Number(searchParams.get('slippageBps') || '250') || 250)),
      searchParams.get('recipient'),
    );
  }
  if (!(FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(rawTicker)) {
    return NextResponse.json(
      {
        ok: false,
        error: `Unsupported ticker "${rawTicker}". Flagship verified tickers: ${FLAGSHIP_STOCK_TICKERS.join(', ')}.`,
      },
      { status: 400 }
    );
  }
  const ticker = rawTicker as FlagshipStockTicker;
  const payAsset = (searchParams.get('payAsset') || 'USDC').toUpperCase() === 'XLM' ? 'XLM' : 'USDC';
  const payAmount = Math.max(0, Number(searchParams.get('amount') || '100') || 0);
  const slippageBps = Math.min(1000, Math.max(25, Number(searchParams.get('slippageBps') || '250') || 250));

  // A Solana order needs none of the other networks' prices.
  const solanaOnly = venue === 'solana';
  const [stockLive, xlmLive, baseIrisFee, solIrisFee, baseRefQuote] = await Promise.all([
    fetchLiveJupiterStock(ticker),
    fetchLiveXlmUsd(),
    fetchLiveIrisForwardFeeUsd(CCTP_DOMAIN.base),
    fetchLiveIrisForwardFeeUsd(CCTP_DOMAIN.solana),
    solanaOnly ? null : fetchLiveBaseKyberQuote(ticker, 10),
  ]);

  if (!stockLive && !baseRefQuote) {
    return NextResponse.json(
      {
        ok: false,
        error: `Live market prices for ${ticker} are temporarily unavailable on both KyberSwap (Base) and Jupiter (Solana). Parallax refuses to serve fake prices.`,
        priceSource: 'unavailable',
      },
      { status: 503 }
    );
  }
  if (payAsset === 'XLM' && !xlmLive) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Live XLM/USD price (Pyth Hermes / CoinGecko) is temporarily unavailable. Parallax refuses to serve a hardcoded XLM rate.',
        priceSource: 'unavailable',
      },
      { status: 503 }
    );
  }

  const xlmPriceUsd = xlmLive?.price ?? 0;
  const stockPriceUsd = stockLive?.usdPrice ?? baseRefQuote!.impliedUsdPerShare;
  const networkIds: DestinationNetworkId[] = ['solana', 'base', 'robinhood', 'xlayer', 'bsc', 'stellar'];

  const quotes = networkIds.map((networkId) => {
    const effectivePrice =
      networkId === 'base' && baseRefQuote ? baseRefQuote.impliedUsdPerShare : stockPriceUsd;
    const q = computeCrossChainStockQuote({
      networkId,
      ticker,
      payAsset,
      payAmount,
      xlmPriceUsd,
      stockPriceUsd: effectivePrice,
      slippageBps,
    });
    if (networkId === 'base' && baseIrisFee !== null) {
      q.forwardFeeUsd = baseIrisFee;
      q.totalFeeUsd = Math.max(q.totalFeeUsd, baseIrisFee);
      q.wrapperFeeUsd = Math.max(0, q.totalFeeUsd - baseIrisFee);
      q.netUsdcBridged = Math.max(0, q.usdcEquivalent - q.totalFeeUsd);
    } else if (networkId === 'solana' && solIrisFee !== null) {
      q.forwardFeeUsd = solIrisFee;
      q.totalFeeUsd = Math.max(q.totalFeeUsd, solIrisFee);
      q.wrapperFeeUsd = Math.max(0, q.totalFeeUsd - solIrisFee);
      q.netUsdcBridged = Math.max(0, q.usdcEquivalent - q.totalFeeUsd);
    }
    return q;
  });

  // Refine Base (KyberSwap), Robinhood Chain 4663 (LI.FI Intents), Solana (Jupiter), AND BSC (LI.FI) in parallel
  const baseQuote = quotes.find((q) => q.networkId === 'base');
  const rhQuote = quotes.find((q) => q.networkId === 'robinhood');
  const solQuote = quotes.find((q) => q.networkId === 'solana');
  const bscQuote = quotes.find((q) => q.networkId === 'bsc');
  const [liveBaseSwap, liveRobinhoodSwap, liveSolSwap, liveLifiBsc] = await Promise.all([
    baseQuote && !solanaOnly ? fetchLiveBaseKyberQuote(ticker, baseQuote.netUsdcBridged) : Promise.resolve(null),
    rhQuote && !solanaOnly ? fetchLiveLifiRobinhoodQuote(ticker, rhQuote.netUsdcBridged) : Promise.resolve(null),
    solQuote ? fetchLiveJupiterSwapQuote(ticker, solQuote.netUsdcBridged) : Promise.resolve(null),
    bscQuote && !solanaOnly ? fetchLiveLifiBscQuote(ticker, bscQuote.netUsdcBridged) : Promise.resolve(null),
  ]);

  // Extra buffer on XLM pay so minor SDEX price movement doesn't cause false refund on Base
  const floorSlippageBps = payAsset === 'XLM' ? Math.max(slippageBps, 350) : slippageBps;

  if (baseQuote && liveBaseSwap) {
    baseQuote.estimatedRealShares = liveBaseSwap.outShares;
    baseQuote.recommendedMinShares = liveBaseSwap.outShares * (1 - floorSlippageBps / 10_000);
  }
  if (rhQuote && liveRobinhoodSwap) {
    rhQuote.estimatedRealShares = liveRobinhoodSwap.outShares;
    rhQuote.recommendedMinShares = liveRobinhoodSwap.outShares * (1 - floorSlippageBps / 10_000);
    rhQuote.estimatedSeconds = 90 + liveRobinhoodSwap.executionDurationSec;
  }
  if (solQuote && liveSolSwap) {
    solQuote.estimatedRealShares = liveSolSwap.outShares;
    solQuote.recommendedMinShares = liveSolSwap.outShares * (1 - floorSlippageBps / 10_000);
  }
  if (bscQuote && liveLifiBsc) {
    bscQuote.estimatedRealShares = liveLifiBsc.outShares;
    bscQuote.recommendedMinShares = liveLifiBsc.outShares * (1 - floorSlippageBps / 10_000);
    bscQuote.estimatedSeconds = 90 + liveLifiBsc.executionDurationSec;
  }

  const isMainnet = process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet';
  return NextResponse.json({
    ok: true,
    mode: isMainnet ? 'mainnet' : 'testnet',
    honestyNotice: isMainnet
      ? 'Mainnet live pricing (KyberSwap Base + LI.FI Robinhood Chain 4663 + Jupiter Solana + LI.FI BSC + Circle Iris fees) and Mainnet CCTP execution.'
      : 'Live Mainnet market quotes. Stellar execution is currently on Testnet.',
    priceSource: 'kyberswap-base-mainnet+lifi-robinhood-4663+jupiter-solana-mainnet+lifi-bsc-mainnet',
    xlmPriceSource: xlmLive?.source ?? 'unused',
    ticker,
    payAsset,
    payAmount,
    xlmPriceUsd,
    stockPriceUsd,
    baseStockPriceUsd: liveBaseSwap?.impliedUsdPerShare ?? baseRefQuote?.impliedUsdPerShare ?? stockPriceUsd,
    liveBaseMarket: liveBaseSwap
      ? {
          symbol: liveBaseSwap.symbol,
          tokenAddress: liveBaseSwap.tokenAddress,
          usdPrice: liveBaseSwap.impliedUsdPerShare,
          outShares: liveBaseSwap.outShares,
        }
      : null,
    liveRobinhoodMarket: liveRobinhoodSwap,
    liveSolanaMarket: stockLive
      ? {
          ...stockLive,
          priceImpactPct: liveSolSwap?.priceImpactPct ?? null,
        }
      : null,
    liveLifiBscMarket: liveLifiBsc,
    liveCircleFeesUsd: {
      stellarToBase: baseIrisFee,
      stellarToSolana: solIrisFee,
    },
    cctpMainnet: STELLAR_MAINNET_CCTP,
    networks: DESTINATION_NETWORKS,
    quotes,
  });
}
