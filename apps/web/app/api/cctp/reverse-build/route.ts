import { NextResponse } from 'next/server';
import {
  BASE_VERIFIED_STOCKS,
  CCTP_DOMAIN,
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
const BASE_CCTP_V2_TOKEN_MESSENGER = '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d' as Address;
// Circle's official Stellar Mainnet CctpForwarder contract (required for G... account delivery!)
// Raw 32-byte mintRecipient on Stellar is treated by Circle as a C... contract ID; G... accounts
// MUST route through CctpForwarder with the G... StrKey encoded in hookData.
const STELLAR_CCTP_FORWARDER = 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';

const TOKEN_MESSENGER_V2_ABI = parseAbi([
  'function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData) external',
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
 * Non-custodial Base Mainnet (Chain 8453) Reverse Transaction Builder.
 * Supports two fluid phases so the client waits for Base receipts between swap and burn
 * and uses the exact received USDC balance (zero slippage reverts):
 *   - phase: 'swap' -> checks on-chain allowance, builds [approve if needed, KyberSwap Stock -> USDC]
 *   - phase: 'burn' -> checks on-chain USDC allowance, builds [approve if needed, Circle CCTP V2 depositForBurn -> Stellar Domain 27]
 *   - phase: 'all'  -> backwards-compatible full bundle
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      phase?: 'swap' | 'burn' | 'all';
      ticker?: string;
      shares?: number;
      stockAmountRaw?: string;
      usdcAmountRaw?: string;
      senderEvmAddress?: string;
      stellarRecipient?: string;
    };

    const phase = body.phase ?? 'all';
    const rawTicker = (body.ticker ?? 'NVDA').trim().toUpperCase();
    const senderEvm = (body.senderEvmAddress ?? '').trim() as Address;
    const stellarRecipient = (body.stellarRecipient ?? '').trim();

    if (!(FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(rawTicker)) {
      return NextResponse.json({ ok: false, error: `Unsupported ticker "${rawTicker}".` }, { status: 400 });
    }
    if (!/^0x[0-9a-fA-F]{40}$/.test(senderEvm)) {
      return NextResponse.json({ ok: false, error: 'Valid Base 0x sender wallet is required.' }, { status: 400 });
    }
    if (!StrKey.isValidEd25519PublicKey(stellarRecipient)) {
      return NextResponse.json({ ok: false, error: 'Valid Stellar G... recipient address is required.' }, { status: 400 });
    }

    const ticker = rawTicker as FlagshipStockTicker;
    const spec = BASE_VERIFIED_STOCKS[ticker];
    const baseClient = createPublicClient({ chain: base, transport: http(BASE_MAINNET_RPC) });
    const stellarForwarderBytes32 =
      `0x${Buffer.from(StrKey.decodeContract(STELLAR_CCTP_FORWARDER)).toString('hex')}` as Hex;
    const stellarHookData = encodeStellarForwardHook(stellarRecipient);

    // PHASE: BURN ONLY (called right after Step 1 swap confirms, using exact post-swap USDC balance)
    if (phase === 'burn') {
      const burnAmountUsdcRaw = BigInt(body.usdcAmountRaw ?? '0');
      if (burnAmountUsdcRaw <= 10_000n) {
        return NextResponse.json(
          { ok: false, error: 'Received Base USDC amount is too small to bridge via CCTP V2.' },
          { status: 400 }
        );
      }

      const currentUsdcAllowance = await baseClient
        .readContract({
          address: BASE_USDC,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [senderEvm, BASE_CCTP_V2_TOKEN_MESSENGER],
        })
        .catch(() => 0n);

      // Circle CCTP V2 Base->Stellar Fast Transfer fee is 1.3 bps; cap maxFee safely below burnAmount
      const desiredMaxFee = (burnAmountUsdcRaw * 25n) / 10_000n > 1_000n
        ? (burnAmountUsdcRaw * 25n) / 10_000n
        : 1_000n;
      const maxFeeRaw = desiredMaxFee < burnAmountUsdcRaw ? desiredMaxFee : burnAmountUsdcRaw - 1n;

      const txs: Array<{ step: number; kind: 'approve_usdc' | 'cctp_burn'; label: string; to: Address; data: Hex }> = [];
      if (currentUsdcAllowance < burnAmountUsdcRaw) {
        txs.push({
          step: txs.length + 1,
          kind: 'approve_usdc',
          label: 'Approve Base USDC for Circle CCTP V2',
          to: BASE_USDC,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [BASE_CCTP_V2_TOKEN_MESSENGER, maxUint256],
          }),
        });
      }

      txs.push({
        step: txs.length + 1,
        kind: 'cctp_burn',
        label: `Bridge ${(Number(burnAmountUsdcRaw) / 1e6).toFixed(4)} USDC → Stellar (${stellarRecipient.slice(0, 6)}…)`,
        to: BASE_CCTP_V2_TOKEN_MESSENGER,
        data: encodeFunctionData({
          abi: TOKEN_MESSENGER_V2_ABI,
          functionName: 'depositForBurnWithHook',
          args: [
            burnAmountUsdcRaw,
            CCTP_DOMAIN.stellar,
            stellarForwarderBytes32,
            BASE_USDC,
            stellarForwarderBytes32,
            maxFeeRaw,
            1000,
            stellarHookData,
          ],
        }),
      });

      return NextResponse.json({
        ok: true,
        phase: 'burn',
        chainId: 8453,
        burnUsdc: Number(burnAmountUsdcRaw) / 1e6,
        stellarRecipient,
        stellarForwarder: STELLAR_CCTP_FORWARDER,
        stellarMintRecipient: stellarForwarderBytes32,
        transactions: txs,
      });
    }

    // PHASE: SWAP (or ALL)
    const shares = Number(body.shares ?? 0);
    let stockAmountRaw: bigint;
    if (body.stockAmountRaw && /^\d+$/.test(body.stockAmountRaw)) {
      stockAmountRaw = BigInt(body.stockAmountRaw);
    } else {
      if (!Number.isFinite(shares) || shares <= 0) {
        return NextResponse.json({ ok: false, error: 'shares must be positive.' }, { status: 400 });
      }
      stockAmountRaw = BigInt(Math.max(1, Math.floor(shares * 10 ** spec.decimals)));
    }
    if (stockAmountRaw <= 0n) {
      return NextResponse.json({ ok: false, error: 'Sell amount must be greater than zero.' }, { status: 400 });
    }

    // Verify user actually holds enough stock on Base before building swap calldata
    const onChainBalance = await baseClient
      .readContract({
        address: spec.address,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [senderEvm],
      })
      .catch(() => null);

    if (onChainBalance !== null && onChainBalance < stockAmountRaw) {
      return NextResponse.json(
        {
          ok: false,
          error: `Insufficient ${spec.symbol} balance on Base. Wallet has ${(Number(onChainBalance) / 10 ** spec.decimals).toFixed(6)} ${spec.symbol}.`,
        },
        { status: 400 }
      );
    }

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
        { ok: false, error: `No executable Base swap route found for ${spec.symbol} → USDC.` },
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

    // Check existing allowance to skip redundant approve tx when already approved
    const currentStockAllowance = await baseClient
      .readContract({
        address: spec.address,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [senderEvm, swapTarget],
      })
      .catch(() => 0n);

    const transactions: Array<{ step: number; kind: string; label: string; to: Address; data: Hex }> = [];
    if (currentStockAllowance < stockAmountRaw) {
      transactions.push({
        step: transactions.length + 1,
        kind: 'approve_stock',
        label: `Approve ${spec.symbol} for KyberSwap`,
        to: spec.address,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [swapTarget, maxUint256],
        }),
      });
    }

    transactions.push({
      step: transactions.length + 1,
      kind: 'swap_stock',
      label: `Swap ${(Number(stockAmountRaw) / 10 ** spec.decimals).toFixed(6)} ${spec.symbol} → Base USDC`,
      to: swapTarget,
      data: swapData,
    });

    if (phase === 'all') {
      const burnAmountUsdcRaw = (expectedUsdcRaw * 99n) / 100n;
      const desiredMaxFee = (burnAmountUsdcRaw * 25n) / 10_000n > 1_000n
        ? (burnAmountUsdcRaw * 25n) / 10_000n
        : 1_000n;
      const maxFeeRaw = desiredMaxFee < burnAmountUsdcRaw ? desiredMaxFee : burnAmountUsdcRaw - 1n;

      transactions.push({
        step: transactions.length + 1,
        kind: 'approve_usdc',
        label: 'Approve Base USDC for Circle CCTP V2',
        to: BASE_USDC,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: 'approve',
          args: [BASE_CCTP_V2_TOKEN_MESSENGER, maxUint256],
        }),
      });
      transactions.push({
        step: transactions.length + 1,
        kind: 'cctp_burn',
        label: `Bridge USDC on Circle CCTP V2 → Stellar (${stellarRecipient.slice(0, 6)}…)`,
        to: BASE_CCTP_V2_TOKEN_MESSENGER,
        data: encodeFunctionData({
          abi: TOKEN_MESSENGER_V2_ABI,
          functionName: 'depositForBurnWithHook',
          args: [
            burnAmountUsdcRaw,
            CCTP_DOMAIN.stellar,
            stellarForwarderBytes32,
            BASE_USDC,
            stellarForwarderBytes32,
            maxFeeRaw,
            1000,
            stellarHookData,
          ],
        }),
      });
    }

    return NextResponse.json({
      ok: true,
      phase,
      chainId: 8453,
      ticker,
      stockSymbol: spec.symbol,
      stockAmountRaw: stockAmountRaw.toString(),
      expectedUsdcRaw: expectedUsdcRaw.toString(),
      expectedUsdc: Number(expectedUsdcRaw) / 1e6,
      stellarRecipient,
      stellarForwarder: STELLAR_CCTP_FORWARDER,
      stellarMintRecipient: stellarForwarderBytes32,
      transactions,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to build reverse Base transactions.' },
      { status: 500 }
    );
  }
}
