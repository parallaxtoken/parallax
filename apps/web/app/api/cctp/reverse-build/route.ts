import { NextResponse } from 'next/server';
import {
  BASE_VERIFIED_STOCKS,
  CCTP_DOMAIN,
  FLAGSHIP_STOCK_TICKERS,
  type FlagshipStockTicker,
} from '@parallax/registry';
import { StrKey } from '@stellar/stellar-sdk';
import { encodeFunctionData, erc20Abi, parseAbi, type Address, type Hex } from 'viem';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as Address;
const BASE_CCTP_V2_TOKEN_MESSENGER = '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d' as Address;
const ZERO_BYTES32 = '0x0000000000000000000000000000000000000000000000000000000000000000' as Hex;

const TOKEN_MESSENGER_V2_ABI = parseAbi([
  'function depositForBurn(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold) external',
]);

/**
 * Builds non-custodial Base Mainnet (Chain 8453) transactions for the Reverse Stock -> XLM flow:
 *   Tx 1: ERC-20 approve(kyberRouter, stockAmountRaw)
 *   Tx 2: KyberSwap swap(stockToken -> Base USDC)
 *   Tx 3: ERC-20 approve(TokenMessengerV2, expectedUsdcRaw)
 *   Tx 4: Circle CCTP V2 TokenMessengerV2.depositForBurn(USDC -> Stellar Domain 27 -> user G... wallet)
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      ticker?: string;
      shares?: number;
      senderEvmAddress?: string;
      stellarRecipient?: string;
    };

    const rawTicker = (body.ticker ?? 'NVDA').trim().toUpperCase();
    const shares = Number(body.shares ?? 0);
    const senderEvm = (body.senderEvmAddress ?? '').trim();
    const stellarRecipient = (body.stellarRecipient ?? '').trim();

    if (!(FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(rawTicker)) {
      return NextResponse.json({ ok: false, error: `Unsupported ticker "${rawTicker}".` }, { status: 400 });
    }
    if (!Number.isFinite(shares) || shares <= 0) {
      return NextResponse.json({ ok: false, error: 'shares must be positive.' }, { status: 400 });
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(senderEvm)) {
      return NextResponse.json({ ok: false, error: 'Valid Base 0x sender wallet is required.' }, { status: 400 });
    }
    if (!StrKey.isValidEd25519PublicKey(stellarRecipient)) {
      return NextResponse.json({ ok: false, error: 'Valid Stellar G... recipient address is required.' }, { status: 400 });
    }

    const ticker = rawTicker as FlagshipStockTicker;
    const spec = BASE_VERIFIED_STOCKS[ticker];
    const stockAmountRaw = BigInt(Math.max(1, Math.floor(shares * 10 ** spec.decimals)));

    // 1. Live KyberSwap route (Stock -> Base USDC)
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

    if (routeJson.code !== 0 || !routerAddress || !routeSummary || expectedUsdcRaw <= 0n) {
      return NextResponse.json(
        { ok: false, error: `No executable Base swap route found for ${shares} ${spec.symbol} -> USDC.` },
        { status: 422 }
      );
    }

    // 2. Build live KyberSwap swap calldata
    const buildRes = await fetch('https://aggregator-api.kyberswap.com/base/api/v1/route/build', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        routeSummary,
        sender: senderEvm,
        recipient: senderEvm,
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

    // 3. Encode Circle CCTP V2 depositForBurn (Base Domain 6 -> Stellar Domain 27)
    const stellarMintRecipient =
      `0x${Buffer.from(StrKey.decodeEd25519PublicKey(stellarRecipient)).toString('hex')}` as Hex;
    // Leave a 1% slippage buffer on bridged USDC amount so burn succeeds after swap
    const burnAmountUsdcRaw = (expectedUsdcRaw * 99n) / 100n;
    const maxFeeRaw = 100_000n; // $0.10 max Circle fast fee

    const approveStockData = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [swapTarget, stockAmountRaw],
    });
    const approveUsdcData = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'approve',
      args: [BASE_CCTP_V2_TOKEN_MESSENGER, burnAmountUsdcRaw],
    });
    const depositForBurnData = encodeFunctionData({
      abi: TOKEN_MESSENGER_V2_ABI,
      functionName: 'depositForBurn',
      args: [
        burnAmountUsdcRaw,
        CCTP_DOMAIN.stellar,
        stellarMintRecipient,
        BASE_USDC,
        ZERO_BYTES32,
        maxFeeRaw,
        1000,
      ],
    });

    return NextResponse.json({
      ok: true,
      chainId: 8453,
      ticker,
      stockSymbol: spec.symbol,
      expectedUsdc: Number(expectedUsdcRaw) / 1e6,
      burnUsdc: Number(burnAmountUsdcRaw) / 1e6,
      stellarRecipient,
      stellarMintRecipient,
      transactions: [
        { step: 1, label: `Approve ${spec.symbol} for KyberSwap`, to: spec.address, data: approveStockData },
        { step: 2, label: `Swap ${shares} ${spec.symbol} -> Base USDC`, to: swapTarget, data: swapData },
        { step: 3, label: 'Approve Base USDC for Circle CCTP V2', to: BASE_USDC, data: approveUsdcData },
        {
          step: 4,
          label: `Burn USDC on Circle CCTP V2 -> Stellar (${stellarRecipient.slice(0, 8)}…)`,
          to: BASE_CCTP_V2_TOKEN_MESSENGER,
          data: depositForBurnData,
        },
      ],
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to build reverse Base transactions.' },
      { status: 500 }
    );
  }
}
