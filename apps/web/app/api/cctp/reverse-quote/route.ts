import { NextResponse } from 'next/server';
import {
  BASE_VERIFIED_STOCKS,
  CCTP_DOMAIN,
  FLAGSHIP_STOCK_TICKERS,
  ROBINHOOD_VERIFIED_STOCKS,
  SOLANA_USDC_MINT,
  SOLANA_VERIFIED_XSTOCKS,
  STELLAR_MAINNET_CCTP,
  type FlagshipStockTicker,
} from '@parallax/registry';
import { StrKey } from '@stellar/stellar-sdk';
import { fetchRobinhoodAsset, fetchRobinhoodPrice } from '@/lib/server/robinhood';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
// Official Circle CCTP V2 TokenMessengerV2 on Base Mainnet (Chain 8453)
const BASE_CCTP_V2_TOKEN_MESSENGER = '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d';
const PYTH_XLM_FEED_ID = 'b7a8eba68a997cd0210c2e1e4ee811ad2d174b3611c22d9ebf16f4cb7e9ba850';
const STELLAR_CIRCLE_USDC_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

async function fetchLiveXlmUsd(): Promise<number> {
  try {
    const res = await fetch(
      `https://hermes.pyth.network/v2/updates/price/latest?ids[]=${PYTH_XLM_FEED_ID}`,
      { signal: AbortSignal.timeout(5_000), cache: 'no-store' }
    );
    if (res.ok) {
      const json = (await res.json()) as {
        parsed?: Array<{ price?: { price?: string; expo?: number } }>;
      };
      const p = json.parsed?.[0]?.price;
      if (p?.price && typeof p.expo === 'number') {
        const val = Number(p.price) * 10 ** p.expo;
        if (Number.isFinite(val) && val > 0) return val;
      }
    }
  } catch {
    /* fallback */
  }
  return 0.12;
}

async function fetchStellarSdexUsdcToXlm(usdcAmount: number): Promise<number | null> {
  if (usdcAmount <= 0) return null;
  try {
    const url =
      `https://horizon.stellar.org/paths/strict-send` +
      `?source_asset_type=credit_alphanum4&source_asset_code=USDC` +
      `&source_asset_issuer=${STELLAR_CIRCLE_USDC_ISSUER}` +
      `&source_amount=${usdcAmount.toFixed(6)}` +
      `&destination_assets=native`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6_000), cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as {
        _embedded?: { records?: Array<{ destination_amount?: string }> };
      };
      const best = json._embedded?.records?.[0]?.destination_amount;
      if (best && Number(best) > 0) return Number(best);
    }
  } catch {
    /* fallback to Pyth */
  }
  return null;
}

/**
 * Reverse Stock-to-XLM Off-Ramp Quoter & Non-Custodial Execution Plan Builder.
 * Reverses Parallax's Base/Solana stock position back into native Stellar XLM:
 *   Leg 1: Burn/Swap Tokenized Stock (e.g. NVDAc on Base or NVDAx on Solana) -> Native USDC
 *   Leg 2: Circle CCTP V2 Burn (Base Domain 6 / Solana Domain 5 -> Stellar Domain 27)
 *   Leg 3: Native Stellar SDEX pathPaymentStrictSend (Circle USDC -> Native XLM)
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const rawTicker = (searchParams.get('ticker') || 'NVDA').trim().toUpperCase();
  const shares = Number(searchParams.get('shares') || '0.05');
  const rawSource = (searchParams.get('sourceChain') || 'base').toLowerCase();
  const sourceChain: 'base' | 'robinhood' | 'solana' =
    rawSource === 'solana' ? 'solana' : rawSource === 'robinhood' ? 'robinhood' : 'base';
  const stellarRecipient = (searchParams.get('stellarRecipient') || '').trim();

  const isStablecoinUsdc = rawTicker === 'USDC';
  if (!isStablecoinUsdc && !(FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(rawTicker)) {
    return NextResponse.json({ ok: false, error: `Unsupported ticker "${rawTicker}".` }, { status: 400 });
  }
  if (!Number.isFinite(shares) || shares <= 0) {
    return NextResponse.json({ ok: false, error: 'shares must be a positive number.' }, { status: 400 });
  }

  const xlmPriceUsd = await fetchLiveXlmUsd();

  let stockSymbol = '';
  let stockTokenAddress = '';
  let usdcOutGross = 0;
  let routeVenue = '';
  let kyberRouterAddress: string | null = null;
  let kyberRouteSummary: unknown = null;
  let stockAmountRaw = '0';

  if (isStablecoinUsdc) {
    stockSymbol = 'USDC';
    stockTokenAddress = sourceChain === 'base' ? BASE_USDC : SOLANA_USDC_MINT;
    stockAmountRaw = BigInt(Math.max(1, Math.floor(shares * 1e6))).toString();
    usdcOutGross = shares;
    routeVenue =
      sourceChain === 'base'
        ? 'Circle CCTP V2 Direct Native USDC (Base 8453 → Stellar 27)'
        : 'Circle CCTP V2 Direct Native USDC (Solana → Stellar 27)';
  } else if (sourceChain === 'base') {
    const ticker = rawTicker as FlagshipStockTicker;
    const spec = BASE_VERIFIED_STOCKS[ticker];
    stockSymbol = spec.symbol;
    stockTokenAddress = spec.address;
    const rawUnits = BigInt(Math.max(1, Math.floor(shares * 10 ** spec.decimals)));
    stockAmountRaw = rawUnits.toString();
    try {
      const res = await fetch(
        `https://aggregator-api.kyberswap.com/base/api/v1/routes?tokenIn=${spec.address}&tokenOut=${BASE_USDC}&amountIn=${stockAmountRaw}`,
        { signal: AbortSignal.timeout(7_000), cache: 'no-store' }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          code?: number;
          data?: { routerAddress?: string; routeSummary?: { amountOut?: string } };
        };
        const outRaw = Number(json.data?.routeSummary?.amountOut ?? 0);
        if (json.code === 0 && outRaw > 0) {
          usdcOutGross = outRaw / 1e6;
          routeVenue = 'KyberSwap Aggregator (Base Mainnet 8453)';
          kyberRouterAddress = json.data?.routerAddress ?? null;
          kyberRouteSummary = json.data?.routeSummary ?? null;
        }
      }
    } catch {
      /* fallback below */
    }
    if (usdcOutGross <= 0) {
      // Fallback quote via inverse Base route if dust-sized amount
      try {
        const inv = await fetch(
          `https://aggregator-api.kyberswap.com/base/api/v1/routes?tokenIn=${BASE_USDC}&tokenOut=${spec.address}&amountIn=100000000`,
          { signal: AbortSignal.timeout(6_000), cache: 'no-store' }
        );
        if (inv.ok) {
          const j = (await inv.json()) as { code?: number; data?: { routeSummary?: { amountOut?: string } } };
          const outSh = Number(j.data?.routeSummary?.amountOut ?? 0) / 10 ** spec.decimals;
          if (j.code === 0 && outSh > 0) {
            usdcOutGross = shares * (100 / outSh) * 0.996;
            routeVenue = 'KyberSwap Base Indicative Reference';
          }
        }
      } catch {
        /* ignore */
      }
    }
  } else if (sourceChain === 'robinhood') {
    const ticker = rawTicker as FlagshipStockTicker;
    const spec = ROBINHOOD_VERIFIED_STOCKS[ticker];
    stockSymbol = `${spec.symbol} (RH)`;
    stockTokenAddress = spec.address;
    const [rhAsset, rhPrice] = await Promise.all([
      fetchRobinhoodAsset(ticker),
      fetchRobinhoodPrice(ticker),
    ]);
    const multNum = Number(rhAsset?.currentMultiplier ?? '1');
    const uiMult = Number.isFinite(multNum) && multNum > 0 ? multNum : 1;
    // User enters underlying UI shares -> raw ERC-20 token units = shares / uiMultiplier
    const rawTokenAmount = shares / uiMult;
    const rawUnits = BigInt(Math.max(1, Math.floor(rawTokenAmount * 1e9))) * 1_000_000_000n;
    stockAmountRaw = rawUnits.toString();

    try {
      const lifiHeaders: Record<string, string> = process.env.LIFI_API_KEY
        ? { 'x-lifi-api-key': process.env.LIFI_API_KEY }
        : {};
      const res = await fetch(
        `https://li.quest/v1/quote?fromChain=4663&toChain=8453` +
          `&fromToken=${spec.address}&toToken=${BASE_USDC}` +
          `&fromAmount=${stockAmountRaw}&fromAddress=0x70997970C51812dc3A010C7d01b50e0d17dc79C8&slippage=0.03`,
        { headers: lifiHeaders, signal: AbortSignal.timeout(8_000), cache: 'no-store' }
      );
      if (res.ok) {
        const j = (await res.json()) as { tool?: string; estimate?: { toAmount?: string } };
        const outRaw = Number(j.estimate?.toAmount ?? 0);
        if (outRaw > 0) {
          usdcOutGross = outRaw / 1e6;
          routeVenue = `LI.FI (${j.tool || 'lifiIntents'}) Robinhood Chain 4663 → Base USDC`;
        }
      }
    } catch {
      /* fallback to live RHJ bid */
    }
    if (usdcOutGross <= 0 && rhPrice?.bid && Number(rhPrice.bid) > 0) {
      usdcOutGross = shares * Number(rhPrice.bid) * 0.995;
      routeVenue = 'Robinhood Chain (4663) RHJ Live Bid Reference';
    }
  } else {
    const ticker = rawTicker as FlagshipStockTicker;
    const spec = SOLANA_VERIFIED_XSTOCKS[ticker];
    stockSymbol = spec.symbol;
    stockTokenAddress = spec.mint;
    const rawUnits = BigInt(Math.max(1, Math.floor(shares * 10 ** spec.decimals)));
    stockAmountRaw = rawUnits.toString();
    try {
      const jupKey = process.env.JUPITER_API_KEY;
      const headers: Record<string, string> = jupKey ? { 'x-api-key': jupKey } : {};
      const res = await fetch(
        `https://api.jup.ag/swap/v1/quote?inputMint=${spec.mint}&outputMint=${SOLANA_USDC_MINT}&amount=${stockAmountRaw}&slippageBps=100`,
        { headers, signal: AbortSignal.timeout(7_000), cache: 'no-store' }
      );
      if (res.ok) {
        const q = (await res.json()) as { outAmount?: string };
        if (q.outAmount && Number(q.outAmount) > 0) {
          usdcOutGross = Number(q.outAmount) / 1e6;
          routeVenue = 'Jupiter v1 Swap (Solana Mainnet)';
        }
      }
    } catch {
      /* fallback */
    }
    if (usdcOutGross <= 0) {
      try {
        const res = await fetch(`https://api.jup.ag/tokens/v2/search?query=${encodeURIComponent(spec.mint)}`, {
          signal: AbortSignal.timeout(6_000),
          cache: 'no-store',
        });
        if (res.ok) {
          const arr = (await res.json()) as Array<{ id?: string; usdPrice?: number }>;
          const m = arr.find((x) => x.id === spec.mint) ?? arr[0];
          if (typeof m?.usdPrice === 'number' && m.usdPrice > 0) {
            usdcOutGross = shares * m.usdPrice * 0.996;
            routeVenue = 'Jupiter Solana xStocks Indicative Reference';
          }
        }
      } catch {
        /* ignore */
      }
    }
  }

  if (usdcOutGross <= 0) {
    return NextResponse.json(
      { ok: false, error: `Live exit liquidity quote unavailable for ${stockSymbol} on ${sourceChain}.` },
      { status: 503 }
    );
  }

  const cctpBridgeFeeUsd = sourceChain === 'base' ? 0.08 : 0.15;
  const netUsdcOnStellar = Math.max(0, Math.floor((usdcOutGross - cctpBridgeFeeUsd) * 1_000_000) / 1_000_000);
  const sdexXlmOut = await fetchStellarSdexUsdcToXlm(netUsdcOnStellar);
  const estimatedXlmOut = sdexXlmOut ?? (xlmPriceUsd > 0 ? (netUsdcOnStellar / xlmPriceUsd) * 0.995 : 0);
  const recommendedMinXlmOut = estimatedXlmOut * 0.98;

  let stellarMintRecipientBytes32: string | null = null;
  let recipientValid: boolean | null = null;
  if (stellarRecipient) {
    const isG = StrKey.isValidEd25519PublicKey(stellarRecipient);
    const isM = StrKey.isValidMed25519PublicKey(stellarRecipient);
    recipientValid = isG || isM;
    if (isG) {
      stellarMintRecipientBytes32 = `0x${Buffer.from(StrKey.decodeEd25519PublicKey(stellarRecipient)).toString('hex')}`;
    } else if (isM) {
      const rawM = StrKey.decodeMed25519PublicKey(stellarRecipient);
      stellarMintRecipientBytes32 = `0x${Buffer.from(rawM.subarray(0, 32)).toString('hex')}`;
    }
  }

  return NextResponse.json({
    ok: true,
    direction: isStablecoinUsdc ? 'USDC_TO_STELLAR' : 'STOCK_TO_XLM',
    ticker: rawTicker,
    shares,
    sourceChain,
    stockSymbol,
    stockTokenAddress,
    stockAmountRaw,
    routeVenue,
    usdcOutGross: Number(usdcOutGross.toFixed(6)),
    cctpBridgeFeeUsd,
    netUsdcOnStellar,
    xlmPriceUsd: Number(xlmPriceUsd.toFixed(5)),
    estimatedXlmOut: Number(estimatedXlmOut.toFixed(4)),
    recommendedMinXlmOut: Number(recommendedMinXlmOut.toFixed(4)),
    sdexQuoteUsed: sdexXlmOut !== null,
    stellarRecipient: stellarRecipient || null,
    recipientValid,
    cctpReversePlan: {
      sourceDomain: sourceChain === 'base' ? CCTP_DOMAIN.base : CCTP_DOMAIN.solana,
      destinationDomain: CCTP_DOMAIN.stellar,
      baseTokenMessengerV2: BASE_CCTP_V2_TOKEN_MESSENGER,
      baseUsdcAddress: BASE_USDC,
      stellarMintRecipientBytes32,
      stellarMessageTransmitter: STELLAR_MAINNET_CCTP.messageTransmitter,
      kyberRouterAddress,
      hasLiveSwapRoute: Boolean(kyberRouteSummary),
    },
    steps: [
      `1. Swap ${shares} ${stockSymbol} -> ${usdcOutGross.toFixed(4)} USDC via ${routeVenue}`,
      `2. Burn ${usdcOutGross.toFixed(4)} USDC on Circle CCTP V2 (${sourceChain.toUpperCase()} -> Stellar Domain 27)`,
      `3. Convert ${netUsdcOnStellar.toFixed(4)} Stellar USDC -> ~${estimatedXlmOut.toFixed(2)} native XLM via Stellar SDEX`,
    ],
    quotedAt: new Date().toISOString(),
  });
}
