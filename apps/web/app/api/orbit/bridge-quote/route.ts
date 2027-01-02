import { NextResponse } from 'next/server';
import {
  BASE_VERIFIED_STOCKS,
  CCTP_DOMAIN,
  FLAGSHIP_STOCK_TICKERS,
  SOLANA_VERIFIED_STOCKS,
  STELLAR_MAINNET_CCTP,
  encodeEvmRecipient32,
  encodeSolanaRecipient32,
  type FlagshipStockTicker,
} from '@parallax/registry';
import { decodeStellarAddress32, validateStellarAddress } from '@/lib/stellarAddress';
import { estimateAquariusXlmToUsdc } from '@parallaxtoken/stellar-sdk';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

type BridgeChainId = 'base' | 'robinhood' | 'solana' | 'arbitrum' | 'bsc' | 'xlayer' | 'stellar';

const CHAIN_META: Record<
  BridgeChainId,
  {
    label: string;
    addressKind: 'evm' | 'solana' | 'stellar';
    cctpDomain: number;
    forwardFeeUsd: number;
    estSeconds: number;
    rail: string;
  }
> = {
  base: {
    label: 'Base Mainnet (8453)',
    addressKind: 'evm',
    cctpDomain: CCTP_DOMAIN.base,
    forwardFeeUsd: 0.05,
    estSeconds: 90,
    rail: 'Stellar ParallaxCctpEntry -> Circle CCTP V2 (Domain 6) -> Base Wallet',
  },
  robinhood: {
    label: 'Robinhood Chain (4663 · USDG)',
    addressKind: 'evm',
    cctpDomain: CCTP_DOMAIN.base,
    forwardFeeUsd: 0.06,
    estSeconds: 95,
    rail: 'Stellar ParallaxCctpEntry -> Circle CCTP V2 -> LI.FI Across -> Robinhood Chain (4663) USDG',
  },
  solana: {
    label: 'Solana Mainnet',
    addressKind: 'solana',
    cctpDomain: CCTP_DOMAIN.solana,
    forwardFeeUsd: 0.15,
    estSeconds: 110,
    rail: 'Stellar ParallaxCctpEntry -> Circle CCTP V2 (Domain 5) -> Solana Wallet',
  },
  arbitrum: {
    label: 'Arbitrum One (42161)',
    addressKind: 'evm',
    cctpDomain: CCTP_DOMAIN.arbitrum,
    forwardFeeUsd: 0.06,
    estSeconds: 90,
    rail: 'Stellar ParallaxCctpEntry -> Circle CCTP V2 (Domain 3) -> Arbitrum Wallet',
  },
  xlayer: {
    label: 'X Layer (196)',
    addressKind: 'evm',
    cctpDomain: CCTP_DOMAIN.xlayer,
    forwardFeeUsd: 0.05,
    estSeconds: 90,
    rail: 'Stellar ParallaxCctpEntry -> Circle CCTP V2 (Domain 37) -> X Layer Wallet',
  },
  bsc: {
    label: 'BNB Smart Chain (56)',
    addressKind: 'evm',
    cctpDomain: CCTP_DOMAIN.base,
    forwardFeeUsd: 0.12,
    estSeconds: 140,
    rail: 'Stellar ParallaxCctpEntry -> Circle CCTP V2 -> Base-to-BSC Intent Rail',
  },
  stellar: {
    label: 'Stellar Mainnet (Direct SDEX)',
    addressKind: 'stellar',
    cctpDomain: CCTP_DOMAIN.stellar,
    forwardFeeUsd: 0,
    estSeconds: 6,
    rail: 'Stellar Native SDEX / Payment (0-hop instant finality)',
  },
};

const STELLAR_IRIS_BASE = STELLAR_MAINNET_CCTP.irisApiBase;

async function fetchLiveIrisForwardFeeUsd(destDomain: number, fallbackUsd: number): Promise<number> {
  if (destDomain === CCTP_DOMAIN.stellar) return 0;
  try {
    const res = await fetch(
      `${STELLAR_IRIS_BASE}/v2/burn/USDC/fees/${CCTP_DOMAIN.stellar}/${destDomain}?forward=true`,
      { signal: AbortSignal.timeout(5_000), cache: 'no-store' }
    );
    if (res.ok) {
      const rows = (await res.json()) as Array<{ forwardFee?: { high?: number } }>;
      const high = rows?.[0]?.forwardFee?.high;
      if (typeof high === 'number' && high > 0) {
        // Add +20% headroom on Circle maxFee (Circle only deducts actual executed gas fee, never unused cap)
        const buffered = Math.ceil((high / 1_000_000) * 1.2 * 1000) / 1000;
        return Math.max(fallbackUsd, buffered);
      }
    }
  } catch {
    /* use safe fallback */
  }
  return fallbackUsd;
}

async function fetchLiveXlmUsd(): Promise<{ price: number; source: string }> {
  const PYTH_XLM_FEED_ID = 'b7a8eba68a997cd0210c2e1e4ee811ad2d174b3611c22d9ebf16f4cb7e9ba850';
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
    /* fallback */
  }

  // 3. Fallback: Pyth Hermes live XLM/USD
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
        if (Number.isFinite(val) && val > 0) return { price: val, source: 'pyth-hermes' };
      }
    }
  } catch {
    /* fallback below */
  }
  return { price: 0.12, source: 'fallback' };
}

async function fetchStockUsd(ticker: FlagshipStockTicker): Promise<number | null> {
  const spec = BASE_VERIFIED_STOCKS[ticker];
  try {
    const res = await fetch(
      `https://aggregator-api.kyberswap.com/base/api/v1/routes?tokenIn=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913&tokenOut=${spec.address}&amountIn=100000000`,
      { signal: AbortSignal.timeout(6_000), cache: 'no-store' }
    );
    if (res.ok) {
      const json = (await res.json()) as { code?: number; data?: { routeSummary?: { amountOut?: string } } };
      const outRaw = Number(json.data?.routeSummary?.amountOut ?? 0);
      if (json.code === 0 && outRaw > 0) {
        const shares = outRaw / 10 ** spec.decimals;
        if (shares > 0) return 100 / shares;
      }
    }
  } catch {
    /* fallback */
  }
  try {
    const sol = SOLANA_VERIFIED_STOCKS[ticker];
    const res = await fetch(`https://api.jup.ag/tokens/v2/search?query=${encodeURIComponent(sol.mint)}`, {
      signal: AbortSignal.timeout(6_000),
      cache: 'no-store',
    });
    if (res.ok) {
      const arr = (await res.json()) as Array<{ id?: string; usdPrice?: number }>;
      const match = arr.find((x) => x.id === sol.mint) ?? arr[0];
      if (typeof match?.usdPrice === 'number' && match.usdPrice > 0) return match.usdPrice;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function validateRecipient(chain: BridgeChainId, recipient: string): { valid: boolean; encoded32Hex?: string; error?: string } {
  const trimmed = recipient.trim();
  if (!trimmed) return { valid: false, error: 'Destination wallet address is required.' };
  const kind = CHAIN_META[chain].addressKind;
  if (kind === 'evm') {
    try {
      const bytes = encodeEvmRecipient32(trimmed);
      return { valid: true, encoded32Hex: `0x${Buffer.from(bytes).toString('hex')}` };
    } catch (e) {
      return { valid: false, error: e instanceof Error ? e.message : 'Invalid EVM 0x address.' };
    }
  }
  if (kind === 'solana') {
    try {
      const bytes = encodeSolanaRecipient32(trimmed);
      return { valid: true, encoded32Hex: `0x${Buffer.from(bytes).toString('hex')}` };
    } catch (e) {
      return { valid: false, error: e instanceof Error ? e.message : 'Invalid Solana Base58 address.' };
    }
  }
  const stellarCheck = validateStellarAddress(trimmed, { fieldLabel: 'Stellar recipient address' });
  if (stellarCheck.valid) {
    const bytes = decodeStellarAddress32(trimmed);
    if (bytes) {
      return { valid: true, encoded32Hex: `0x${Buffer.from(bytes).toString('hex')}` };
    }
  }
  return { valid: false, error: stellarCheck.error ?? 'Invalid Stellar address.' };
}

/**
 * Zebra-Style Stellar-to-Any-Wallet Cross-Chain Exchange Quoter.
 * Lets a Stellar wallet (XLM or USDC) bridge & exchange value to ANY wallet on
 * Base, Solana, Arbitrum, BNB Chain, X Layer, or Stellar — delivering USDC, XLM, or tokenized stocks.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const payAsset = (searchParams.get('payAsset') || 'XLM').toUpperCase() === 'USDC' ? 'USDC' : 'XLM';
  const amount = Number(searchParams.get('amount') || '25');
  const destChainRaw = (searchParams.get('destChain') || 'base').toLowerCase() as BridgeChainId;
  const destAssetRaw = (searchParams.get('destAsset') || 'USDC').toUpperCase();
  const recipient = (searchParams.get('recipient') || '').trim();

  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ ok: false, error: 'amount must be a positive number.' }, { status: 400 });
  }
  if (!(destChainRaw in CHAIN_META)) {
    return NextResponse.json({ ok: false, error: `Unsupported destination chain "${destChainRaw}".` }, { status: 400 });
  }

  const meta = CHAIN_META[destChainRaw];
  const isStock = (FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(destAssetRaw);
  const safeBaseFeeFallback = destChainRaw === 'solana' ? 0.14 : destChainRaw === 'stellar' ? 0 : 0.08;
  const [xlmLive, stockPriceUsd, liveForwardFeeUsd] = await Promise.all([
    fetchLiveXlmUsd(),
    isStock ? fetchStockUsd(destAssetRaw as FlagshipStockTicker) : Promise.resolve(null),
    fetchLiveIrisForwardFeeUsd(meta.cctpDomain, safeBaseFeeFallback),
  ]);
  const xlmPriceUsd = xlmLive.price;

  const grossUsd = payAsset === 'XLM' ? amount * xlmPriceUsd : amount;
  const pctFee = destChainRaw === 'stellar' ? 0 : grossUsd * 0.001;
  const totalFeeUsd = destChainRaw === 'stellar' ? 0 : Math.max(pctFee, 0.1, liveForwardFeeUsd);
  const netUsdc = Math.max(0, Math.floor((grossUsd - totalFeeUsd) * 1_000_000) / 1_000_000);

  let estimatedReceiveAmount = netUsdc;
  let receiveSymbol = destAssetRaw;

  if (destAssetRaw === 'XLM') {
    estimatedReceiveAmount = xlmPriceUsd > 0 ? netUsdc / xlmPriceUsd : 0;
  } else if (destChainRaw === 'bsc' && destAssetRaw === 'USDC' && netUsdc >= 1) {
    // Live Base USDC -> BSC USDC quote via LI.FI Diamond (Across)
    try {
      const lifiRes = await fetch(
        `https://li.quest/v1/quote?fromChain=8453&toChain=56&fromToken=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913&toToken=0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d&fromAmount=${Math.floor(netUsdc * 1_000_000)}&fromAddress=0xA4327C2dE0e95a02F2171606d0EF554B63Af3bF3`,
        { signal: AbortSignal.timeout(7_000), cache: 'no-store' }
      );
      if (lifiRes.ok) {
        const lj = (await lifiRes.json()) as { estimate?: { toAmount?: string } };
        const toRaw = Number(lj.estimate?.toAmount ?? 0);
        if (toRaw > 0) estimatedReceiveAmount = toRaw / 1e18;
      }
    } catch {
      /* keep netUsdc estimate */
    }
  } else if (destChainRaw === 'robinhood' && (destAssetRaw === 'USDC' || destAssetRaw === 'USDG') && netUsdc >= 1) {
    // Live Base USDC -> Robinhood Chain (4663) USDG quote via LI.FI Across (~0-6s)
    receiveSymbol = 'USDG';
    try {
      const lifiRes = await fetch(
        `https://li.quest/v1/quote?fromChain=8453&toChain=4663&fromToken=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913&toToken=0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168&fromAmount=${Math.floor(netUsdc * 1_000_000)}&fromAddress=0xA4327C2dE0e95a02F2171606d0EF554B63Af3bF3`,
        { signal: AbortSignal.timeout(7_000), cache: 'no-store' }
      );
      if (lifiRes.ok) {
        const lj = (await lifiRes.json()) as { estimate?: { toAmount?: string } };
        const toRaw = Number(lj.estimate?.toAmount ?? 0);
        if (toRaw > 0) estimatedReceiveAmount = toRaw / 1e6;
      }
    } catch {
      /* keep netUsdc estimate */
    }
  } else if (isStock && stockPriceUsd && stockPriceUsd > 0) {
    estimatedReceiveAmount = netUsdc / stockPriceUsd;
    receiveSymbol =
      destChainRaw === 'base'
        ? BASE_VERIFIED_STOCKS[destAssetRaw as FlagshipStockTicker].symbol
        : destChainRaw === 'solana'
          ? SOLANA_VERIFIED_STOCKS[destAssetRaw as FlagshipStockTicker].symbol
          : destAssetRaw;
  }

  const recipientCheck = recipient ? validateRecipient(destChainRaw, recipient) : null;

  return NextResponse.json({
    ok: true,
    payAsset,
    payAmount: amount,
    xlmPriceUsd: Number(xlmPriceUsd.toFixed(5)),
    xlmPriceSource: xlmLive.source,
    grossUsd: Number(grossUsd.toFixed(4)),
    totalFeeUsd: Number(totalFeeUsd.toFixed(4)),
    forwardFeeUsd: liveForwardFeeUsd,
    minUsdcRequired: destChainRaw === 'solana' ? 1.7 : destChainRaw === 'stellar' ? 0.1 : 1.0,
    netUsdcBridged: netUsdc,
    destChain: destChainRaw,
    destChainLabel: meta.label,
    destDomain: meta.cctpDomain,
    destAsset: destAssetRaw,
    receiveSymbol,
    estimatedReceiveAmount: Number(estimatedReceiveAmount.toFixed(6)),
    stockPriceUsd: stockPriceUsd ? Number(stockPriceUsd.toFixed(4)) : null,
    estimatedSeconds: meta.estSeconds,
    rail: meta.rail,
    stellarCctpEntry: 'CBI5TAWZE6IIVIA7IXVZBA43O6CSN7NLOGK44Y5F3NVEZPUXVM2EIZO3',
    circleTokenMessenger: STELLAR_MAINNET_CCTP.tokenMessengerMinter,
    recipientCheck,
    quotedAt: new Date().toISOString(),
  });
}
