import { NextResponse } from 'next/server';
import {
  BASE_VERIFIED_STOCKS,
  FLAGSHIP_STOCK_TICKERS,
  type FlagshipStockTicker,
} from '@parallax/registry';
import { StrKey } from '@stellar/stellar-sdk';
import {
  createPublicClient,
  encodeFunctionData,
  erc20Abi,
  http,
  maxUint256,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';
import { base } from 'viem/chains';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

const BASE_MAINNET_RPC = process.env.BASE_MAINNET_RPC_URL || 'https://mainnet.base.org';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as Address;
// Live immutable zero-admin ParallaxBaseReverseRouter deployed on Base Mainnet (8453)
const BASE_REVERSE_ROUTER = (process.env.NEXT_PUBLIC_BASE_REVERSE_ROUTER ||
  '0xac0261121957ccbF1D66F4469F3fA324b3ec1DCd') as Address;
const STELLAR_CCTP_FORWARDER = 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';

const REVERSE_ROUTER_ABI = parseAbi([
  'function sellStockToStellar(address stockToken, uint256 stockAmount, address swapRouter, bytes swapData, uint256 minUsdcOut, uint256 maxCctpFee, uint32 minFinalityThreshold, bytes stellarHookData) external returns (uint256 usdcBurned)',
]);

function encodeStellarForwardHook(recipient: string): Hex {
  const body = Buffer.from(recipient, 'utf8');
  const hook = Buffer.alloc(32 + body.length);
  hook.writeUInt32BE(0, 24); // version = 0
  hook.writeUInt32BE(body.length, 28); // StrKey byte length (56 for G...)
  body.copy(hook, 32);
  return `0x${hook.toString('hex')}` as Hex;
}

/**
 * 1-Click Atomic Base Mainnet (8453) Reverse Stock-to-Stellar Builder.
 *
 * Routes through immutable `ParallaxBaseReverseRouter` (0xac0261121957ccbF1D66F4469F3fA324b3ec1DCd):
 *   - If stockToken is already approved -> returns 1 SINGLE transaction (`sellStockToStellar`)
 *     that atomically pulls stock, swaps via KyberSwap to Base USDC, and burns on Circle CCTP V2
 *     into Circle's official Stellar `CctpForwarder` (CBZL2…DF5T) carrying the user's G… StrKey!
 *   - If first-time approval -> returns `[approve, sellStockToStellar]` so EIP-5792 `wallet_sendCalls`
 *     executes BOTH in 1 single confirmation popup (or 1-time approve + 1 sell on legacy wallets).
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      ticker?: string;
      shares?: number;
      stockAmountRaw?: string;
      senderEvmAddress?: string;
      stellarRecipient?: string;
    };

    const rawTicker = (body.ticker ?? 'NVDA').trim().toUpperCase();
    const senderEvm = (body.senderEvmAddress ?? '').trim() as Address;
    const stellarRecipient = (body.stellarRecipient ?? '').trim();

    if (!(FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(rawTicker)) {
      return NextResponse.json({ ok: false, error: `Unsupported ticker "${rawTicker}".` }, { status: 400 });
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(senderEvm)) {
      return NextResponse.json({ ok: false, error: 'Valid Base 0x sender wallet is required.' }, { status: 400 });
    }
    if (
      !StrKey.isValidEd25519PublicKey(stellarRecipient) &&
      !StrKey.isValidMed25519PublicKey(stellarRecipient)
    ) {
      return NextResponse.json(
        { ok: false, error: 'Valid Stellar G… (or muxed M…) recipient address is required.' },
        { status: 400 }
      );
    }

    const ticker = rawTicker as FlagshipStockTicker;
    const spec = BASE_VERIFIED_STOCKS[ticker];
    const baseClient = createPublicClient({ chain: base, transport: http(BASE_MAINNET_RPC) });

    let stockAmountRaw: bigint;
    if (body.stockAmountRaw && /^\d+$/.test(body.stockAmountRaw)) {
      stockAmountRaw = BigInt(body.stockAmountRaw);
    } else {
      const shares = Number(body.shares ?? 0);
      if (!Number.isFinite(shares) || shares <= 0) {
        return NextResponse.json({ ok: false, error: 'shares must be positive.' }, { status: 400 });
      }
      stockAmountRaw = BigInt(Math.max(1, Math.floor(shares * 10 ** spec.decimals)));
    }
    if (stockAmountRaw <= 0n) {
      return NextResponse.json({ ok: false, error: 'Sell amount must be greater than zero.' }, { status: 400 });
    }

    // Verify seller holds enough stock on Base before building swap calldata
    const [onChainBalance, currentAllowance] = await Promise.all([
      baseClient
        .readContract({
          address: spec.address,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [senderEvm],
        })
        .catch(() => null),
      baseClient
        .readContract({
          address: spec.address,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [senderEvm, BASE_REVERSE_ROUTER],
        })
        .catch(() => 0n),
    ]);

    if (onChainBalance !== null && onChainBalance < stockAmountRaw) {
      return NextResponse.json(
        {
          ok: false,
          error: `Insufficient ${spec.symbol} balance on Base. Wallet has ${(Number(onChainBalance) / 10 ** spec.decimals).toFixed(6)} ${spec.symbol}.`,
        },
        { status: 400 }
      );
    }

    // 1. Live KyberSwap Base route (Stock -> USDC)
    const routeRes = await fetch(
      `https://aggregator-api.kyberswap.com/base/api/v1/routes?tokenIn=${spec.address}&tokenOut=${BASE_USDC}&amountIn=${stockAmountRaw.toString()}`,
      { signal: AbortSignal.timeout(8_000), cache: 'no-store' }
    );
    if (!routeRes.ok) {
      return NextResponse.json({ ok: false, error: 'KyberSwap Base route API unreachable.' }, { status: 502 });
    }
    const routeJson = (await routeRes.json()) as {
      code?: number;
      data?: { routerAddress?: string; routeSummary?: { amountOut?: string } };
    };
    const routerAddress = routeJson.data?.routerAddress as Address | undefined;
    const routeSummary = routeJson.data?.routeSummary;
    const expectedUsdcRaw = BigInt(routeSummary?.amountOut ?? '0');

    if (routeJson.code !== 0 || !routerAddress || !routeSummary || expectedUsdcRaw <= 10_000n) {
      return NextResponse.json(
        { ok: false, error: `No executable Base swap route found for ${spec.symbol} → USDC.` },
        { status: 422 }
      );
    }

    // 2. Build KyberSwap calldata with ParallaxBaseReverseRouter as sender AND recipient!
    const buildRes = await fetch('https://aggregator-api.kyberswap.com/base/api/v1/route/build', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        routeSummary,
        sender: BASE_REVERSE_ROUTER,
        recipient: BASE_REVERSE_ROUTER,
        slippageTolerance: 150, // 1.5%
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!buildRes.ok) {
      return NextResponse.json({ ok: false, error: 'KyberSwap Base calldata builder failed.' }, { status: 502 });
    }
    const buildJson = (await buildRes.json()) as {
      code?: number;
      data?: { data?: Hex; routerAddress?: Address };
    };
    const swapData = buildJson.data?.data;
    const swapTarget = (buildJson.data?.routerAddress ?? routerAddress) as Address;
    if (buildJson.code !== 0 || !swapData) {
      return NextResponse.json({ ok: false, error: 'Could not encode KyberSwap swap calldata.' }, { status: 502 });
    }

    const minUsdcOutRaw = (expectedUsdcRaw * 98n) / 100n; // 2% slippage floor
    const desiredMaxFee =
      (expectedUsdcRaw * 25n) / 10_000n > 1_000n ? (expectedUsdcRaw * 25n) / 10_000n : 1_000n;
    const maxFeeRaw = desiredMaxFee < minUsdcOutRaw ? desiredMaxFee : minUsdcOutRaw - 1n;
    const stellarHookData = encodeStellarForwardHook(stellarRecipient);

    const sellCallData = encodeFunctionData({
      abi: REVERSE_ROUTER_ABI,
      functionName: 'sellStockToStellar',
      args: [
        spec.address,
        stockAmountRaw,
        swapTarget,
        swapData,
        minUsdcOutRaw,
        maxFeeRaw,
        1000, // Circle Fast Transfer (1.3 bps)
        stellarHookData,
      ],
    });

    const transactions: Array<{ step: number; kind: 'approve_stock' | 'atomic_sell'; label: string; to: Address; data: Hex }> = [];

    if (currentAllowance < stockAmountRaw) {
      transactions.push({
        step: 1,
        kind: 'approve_stock',
        label: `Approve ${spec.symbol} once for Parallax Reverse Router`,
        to: spec.address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [BASE_REVERSE_ROUTER, maxUint256],
        }),
      });
    }

    transactions.push({
      step: transactions.length + 1,
      kind: 'atomic_sell',
      label: `1-Click Sell ${(Number(stockAmountRaw) / 10 ** spec.decimals).toFixed(6)} ${spec.symbol} → Stellar (${stellarRecipient.slice(0, 6)}…)`,
      to: BASE_REVERSE_ROUTER,
      data: sellCallData,
    });

    return NextResponse.json({
      ok: true,
      mode: 'one_click_atomic',
      chainId: 8453,
      reverseRouter: BASE_REVERSE_ROUTER,
      stellarForwarder: STELLAR_CCTP_FORWARDER,
      ticker,
      stockSymbol: spec.symbol,
      stockAmountRaw: stockAmountRaw.toString(),
      expectedUsdcRaw: expectedUsdcRaw.toString(),
      expectedUsdc: Number(expectedUsdcRaw) / 1e6,
      needsApproval: currentAllowance < stockAmountRaw,
      stellarRecipient,
      transactions,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to build 1-click reverse Base sell.' },
      { status: 500 }
    );
  }
}
