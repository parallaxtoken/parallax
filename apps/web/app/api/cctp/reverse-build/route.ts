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
  getAddress,
  http,
  parseAbi,
  type Address,
  type Hex,
} from 'viem';
import { base } from 'viem/chains';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

const BASE_MAINNET_RPC = process.env.BASE_MAINNET_RPC_URL || 'https://mainnet.base.org';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as Address;
// Hardened v2 immutable ParallaxBaseReverseRouter on Base Mainnet (8453) — pinned KyberSwap router, zero arbitrary targets
const BASE_REVERSE_ROUTER = (process.env.NEXT_PUBLIC_BASE_REVERSE_ROUTER ||
  '0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3') as Address;
const PINNED_KYBERSWAP_BASE_ROUTER = '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5' as Address;
const STELLAR_CCTP_FORWARDER = 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';

const REVERSE_ROUTER_V2_ABI = parseAbi([
  'function sellStockToStellar(address stockToken, uint256 stockAmount, bytes swapData, uint256 minUsdcOut, uint256 maxCctpFee, uint32 minFinalityThreshold, bytes stellarHookData) external returns (uint256 usdcBurned)',
]);

function encodeStellarForwardHook(recipient: string): Hex {
  const body = Buffer.from(recipient, 'utf8');
  const hook = Buffer.alloc(32 + body.length);
  hook.writeUInt32BE(0, 24); // version = 0
  hook.writeUInt32BE(body.length, 28); // StrKey byte length (56 for G..., 69 for M...)
  body.copy(hook, 32);
  return `0x${hook.toString('hex')}` as Hex;
}

/**
 * Hardened 1-Click Atomic Base Mainnet (8453) Reverse Stock-to-Stellar Builder.
 *
 * Security invariants:
 *   - Routes exclusively through immutable v2 `ParallaxBaseReverseRouter` (0xEf6A…5cf3),
 *     which has KyberSwap's official Base router (0x6131…37b5) pinned as an immutable.
 *   - Refuses any aggregator quote returning a non-allowlisted routerAddress.
 *   - Approves ONLY the exact `stockAmountRaw` (never unlimited `maxUint256`).
 *   - Pairs exact approve + atomic sell via EIP-5792 `wallet_sendCalls` for 1-popup execution.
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
    const routerAddress = routeJson.data?.routerAddress;
    const routeSummary = routeJson.data?.routeSummary;
    const expectedUsdcRaw = BigInt(routeSummary?.amountOut ?? '0');

    if (routeJson.code !== 0 || !routerAddress || !routeSummary || expectedUsdcRaw <= 10_000n) {
      return NextResponse.json(
        { ok: false, error: `No executable Base swap route found for ${spec.symbol} → USDC.` },
        { status: 422 }
      );
    }

    // 2. Build KyberSwap calldata with hardened v2 ParallaxBaseReverseRouter as sender & recipient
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
      data?: { data?: Hex; routerAddress?: string };
    };
    const swapData = buildJson.data?.data;
    const swapTarget = buildJson.data?.routerAddress ?? routerAddress;
    if (buildJson.code !== 0 || !swapData) {
      return NextResponse.json({ ok: false, error: 'Could not encode KyberSwap swap calldata.' }, { status: 502 });
    }

    // Refuse any non-allowlisted KyberSwap router address (matches on-chain pinned SWAP_ROUTER immutable)
    let normalizedSwapTarget: Address;
    try {
      normalizedSwapTarget = getAddress(swapTarget);
    } catch {
      return NextResponse.json({ ok: false, error: 'Invalid router address returned by KyberSwap.' }, { status: 502 });
    }
    if (normalizedSwapTarget.toLowerCase() !== PINNED_KYBERSWAP_BASE_ROUTER.toLowerCase()) {
      return NextResponse.json(
        { ok: false, error: `Aggregator returned unapproved router ${normalizedSwapTarget}.` },
        { status: 502 }
      );
    }

    const minUsdcOutRaw = (expectedUsdcRaw * 98n) / 100n; // 2% slippage floor
    const desiredMaxFee =
      (expectedUsdcRaw * 25n) / 10_000n > 1_000n ? (expectedUsdcRaw * 25n) / 10_000n : 1_000n;
    const maxFeeRaw = desiredMaxFee < minUsdcOutRaw ? desiredMaxFee : minUsdcOutRaw - 1n;
    const stellarHookData = encodeStellarForwardHook(stellarRecipient);

    const sellCallData = encodeFunctionData({
      abi: REVERSE_ROUTER_V2_ABI,
      functionName: 'sellStockToStellar',
      args: [
        spec.address,
        stockAmountRaw,
        swapData,
        minUsdcOutRaw,
        maxFeeRaw,
        1000, // Circle Fast Transfer (1.3 bps)
        stellarHookData,
      ],
    });

    const transactions: Array<{
      step: number;
      kind: 'approve_stock' | 'atomic_sell';
      label: string;
      to: Address;
      data: Hex;
    }> = [];

    // Exact-amount approval ONLY (never unlimited maxUint256)
    if (currentAllowance < stockAmountRaw) {
      transactions.push({
        step: 1,
        kind: 'approve_stock',
        label: `Approve exact ${(Number(stockAmountRaw) / 10 ** spec.decimals).toFixed(6)} ${spec.symbol} for Parallax Reverse Router`,
        to: spec.address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [BASE_REVERSE_ROUTER, stockAmountRaw],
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
      mode: 'one_click_atomic_v2',
      chainId: 8453,
      reverseRouter: BASE_REVERSE_ROUTER,
      pinnedSwapRouter: PINNED_KYBERSWAP_BASE_ROUTER,
      stellarForwarder: STELLAR_CCTP_FORWARDER,
      ticker,
      stockSymbol: spec.symbol,
      stockAmountRaw: stockAmountRaw.toString(),
      expectedUsdcRaw: expectedUsdcRaw.toString(),
      expectedUsdc: Number(expectedUsdcRaw) / 1e6,
      needsApproval: currentAllowance < stockAmountRaw,
      exactApprovalOnly: true,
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
