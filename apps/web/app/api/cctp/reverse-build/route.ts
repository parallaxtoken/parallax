import { NextResponse } from 'next/server';
import {
  BASE_VERIFIED_STOCKS,
  FLAGSHIP_STOCK_TICKERS,
  type FlagshipStockTicker,
} from '@parallax/registry';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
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
const BASE_TOKEN_MESSENGER_V2 = '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d' as Address;
// Hardened v2 immutable ParallaxBaseReverseRouter on Base Mainnet (8453) — pinned KyberSwap router, zero arbitrary targets
const BASE_REVERSE_ROUTER = (process.env.NEXT_PUBLIC_BASE_REVERSE_ROUTER ||
  '0xEf6A146af6F5Dc830a9A623d46eb6B5ef7EC5cf3') as Address;
const PINNED_KYBERSWAP_BASE_ROUTER = '0x6131B5fae19EA4f9D964eAc0408E4408b66337b5' as Address;
const STELLAR_CCTP_FORWARDER = 'CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T';
const STELLAR_CCTP_FORWARDER_BYTES32 =
  '0x72bd20ff2f8281801bb05b7c29179026933256fabafeb13e94efd8ddbcfcf291' as Hex;

const REVERSE_ROUTER_V2_ABI = parseAbi([
  'function sellStockToStellar(address stockToken, uint256 stockAmount, bytes swapData, uint256 minUsdcOut, uint256 maxCctpFee, uint32 minFinalityThreshold, bytes stellarHookData) external returns (uint256 usdcBurned)',
]);

const TOKEN_MESSENGER_V2_ABI = parseAbi([
  'function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData) external',
]);

function getStellarRelayerPublicKey(): string | null {
  for (const raw of [process.env.STELLAR_MAINNET_RELAYER_SECRET, process.env.STELLAR_SIGNING_SECRET]) {
    const s = (raw ?? '').trim();
    if (s && StrKey.isValidEd25519SecretSeed(s)) {
      try {
        return Keypair.fromSecret(s).publicKey();
      } catch {
        /* continue */
      }
    }
  }
  return null;
}

/**
 * Encodes a trailing user-signed recipient tag appended to Base calldata when auto-converting
 * delivered Stellar USDC -> native XLM (`PXLM` magic + 1-byte length + UTF-8 Stellar StrKey).
 * Solidity's ABI decoder ignores trailing bytes after dynamic calldata, while the Base tx input
 * cryptographically commits the user's exact final Stellar destination without any extra signature.
 */
function encodePxlmRecipientSuffixHex(recipient: string): string {
  const body = Buffer.from(recipient, 'utf8');
  return Buffer.concat([Buffer.from('PXLM', 'utf8'), Buffer.from([body.length]), body]).toString('hex');
}

function encodeStellarForwardHook(recipient: string): Hex {
  const body = Buffer.from(recipient, 'utf8');
  const hook = Buffer.alloc(32 + body.length);
  hook.writeUInt32BE(0, 24); // version = 0
  hook.writeUInt32BE(body.length, 28); // StrKey byte length (56 for G..., 69 for M...)
  body.copy(hook, 32);
  return `0x${hook.toString('hex')}` as Hex;
}

/**
 * Hardened 1-Click Atomic Base Mainnet (8453) Reverse Stock & Stablecoin-to-Stellar Builder.
 *
 * Supports BOTH:
 *   1. Tokenized Stocks (NVDAc..wtQQQM): routes through immutable v2 `ParallaxBaseReverseRouter`
 *      (0xEf6A…5cf3) with pinned KyberSwap router + exact-amount approval.
 *   2. Direct Base USDC Stablecoin (`ticker: 'USDC'`): burns directly via Circle `TokenMessengerV2`
 *      `depositForBurnWithHook` targeting Circle's Stellar `CctpForwarder` (`CBZL2…DF5T`) + exact approval.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      ticker?: string;
      shares?: number;
      stockAmountRaw?: string;
      minUsdcOut?: number;
      senderEvmAddress?: string;
      stellarRecipient?: string;
      receiveAsset?: 'USDC' | 'XLM';
    };

    const rawTicker = (body.ticker ?? 'NVDA').trim().toUpperCase();
    const isStablecoinUsdc = rawTicker === 'USDC';
    const senderEvm = (body.senderEvmAddress ?? '').trim() as Address;
    const stellarRecipient = (body.stellarRecipient ?? '').trim();
    const receiveAsset: 'USDC' | 'XLM' = body.receiveAsset === 'XLM' ? 'XLM' : 'USDC';

    if (!isStablecoinUsdc && !(FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(rawTicker)) {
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

    const baseClient = createPublicClient({ chain: base, transport: http(BASE_MAINNET_RPC) });
    const relayerPubKey = receiveAsset === 'XLM' ? getStellarRelayerPublicKey() : null;
    const autoXlmDelivery = Boolean(receiveAsset === 'XLM' && relayerPubKey);
    const hookTarget = autoXlmDelivery && relayerPubKey ? relayerPubKey : stellarRecipient;
    const stellarHookData = encodeStellarForwardHook(hookTarget);
    const pxlmSuffixHex = autoXlmDelivery ? encodePxlmRecipientSuffixHex(stellarRecipient) : '';

    // PATH A: Direct Base Native USDC Stablecoin -> Stellar USDC / XLM via Circle TokenMessengerV2
    if (isStablecoinUsdc) {
      let usdcAmountRaw: bigint;
      if (body.stockAmountRaw && /^\d+$/.test(body.stockAmountRaw)) {
        usdcAmountRaw = BigInt(body.stockAmountRaw);
      } else {
        const amt = Number(body.shares ?? 0);
        if (!Number.isFinite(amt) || amt < 1) {
          return NextResponse.json(
            { ok: false, error: 'Enter at least 1.00 USDC to bridge Base → Stellar.' },
            { status: 400 }
          );
        }
        usdcAmountRaw = BigInt(Math.floor(amt * 1_000_000));
      }
      if (usdcAmountRaw < 1_000_000n) {
        return NextResponse.json(
          { ok: false, error: 'Minimum Base USDC → Stellar bridge amount is 1.00 USDC.' },
          { status: 400 }
        );
      }

      const [usdcBal, currentAllowance] = await Promise.all([
        baseClient
          .readContract({
            address: BASE_USDC,
            abi: erc20Abi,
            functionName: 'balanceOf',
            args: [senderEvm],
          })
          .catch(() => null),
        baseClient
          .readContract({
            address: BASE_USDC,
            abi: erc20Abi,
            functionName: 'allowance',
            args: [senderEvm, BASE_TOKEN_MESSENGER_V2],
          })
          .catch(() => 0n),
      ]);

      if (usdcBal !== null && usdcBal < usdcAmountRaw) {
        return NextResponse.json(
          {
            ok: false,
            error: `Insufficient Base USDC balance. Wallet has ${(Number(usdcBal) / 1e6).toFixed(4)} USDC.`,
          },
          { status: 400 }
        );
      }

      const desiredMaxFee =
        (usdcAmountRaw * 25n) / 10_000n > 1_000n ? (usdcAmountRaw * 25n) / 10_000n : 1_000n;
      const maxFeeRaw = desiredMaxFee < usdcAmountRaw ? desiredMaxFee : usdcAmountRaw - 1n;

      const rawBurnData = encodeFunctionData({
        abi: TOKEN_MESSENGER_V2_ABI,
        functionName: 'depositForBurnWithHook',
        args: [
          usdcAmountRaw,
          27, // Stellar Domain 27
          STELLAR_CCTP_FORWARDER_BYTES32,
          BASE_USDC,
          STELLAR_CCTP_FORWARDER_BYTES32,
          maxFeeRaw,
          1000, // Circle Fast Transfer (1.3 bps)
          stellarHookData,
        ],
      });
      const burnData = (pxlmSuffixHex ? `${rawBurnData}${pxlmSuffixHex}` : rawBurnData) as Hex;

      const transactions: Array<{
        step: number;
        kind: 'approve_stock' | 'atomic_sell';
        label: string;
        to: Address;
        data: Hex;
      }> = [];

      if (currentAllowance < usdcAmountRaw) {
        transactions.push({
          step: 1,
          kind: 'approve_stock',
          label: `Approve exact ${(Number(usdcAmountRaw) / 1e6).toFixed(4)} Base USDC for Circle CCTP V2`,
          to: BASE_USDC,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [BASE_TOKEN_MESSENGER_V2, usdcAmountRaw],
          }),
        });
      }

      transactions.push({
        step: transactions.length + 1,
        kind: 'atomic_sell',
        label: `1-Click Bridge ${(Number(usdcAmountRaw) / 1e6).toFixed(4)} Base USDC → Stellar (${stellarRecipient.slice(0, 6)}…)`,
        to: BASE_TOKEN_MESSENGER_V2,
        data: burnData,
      });

      return NextResponse.json({
        ok: true,
        mode: 'one_click_usdc_bridge',
        chainId: 8453,
        reverseRouter: BASE_TOKEN_MESSENGER_V2,
        stellarForwarder: STELLAR_CCTP_FORWARDER,
        ticker: 'USDC',
        stockSymbol: 'USDC',
        stockAmountRaw: usdcAmountRaw.toString(),
        expectedUsdcRaw: usdcAmountRaw.toString(),
        expectedUsdc: Number(usdcAmountRaw) / 1e6,
        needsApproval: currentAllowance < usdcAmountRaw,
        exactApprovalOnly: true,
        autoXlmDelivery,
        stellarRecipient,
        transactions,
      });
    }

    // PATH B: Base Tokenized Stock -> USDC -> Stellar via hardened v2 ParallaxBaseReverseRouter
    const ticker = rawTicker as FlagshipStockTicker;
    const spec = BASE_VERIFIED_STOCKS[ticker];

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

    // Honor user's Min Receive floor (when provided and stricter than default 2% floor)
    const defaultMinUsdcOutRaw = (expectedUsdcRaw * 98n) / 100n;
    const userMinUsdcRaw =
      typeof body.minUsdcOut === 'number' && Number.isFinite(body.minUsdcOut) && body.minUsdcOut > 0
        ? BigInt(Math.floor(body.minUsdcOut * 1_000_000))
        : 0n;
    if (userMinUsdcRaw > expectedUsdcRaw) {
      return NextResponse.json(
        {
          ok: false,
          error: `Your Min Receive floor ($${(Number(userMinUsdcRaw) / 1e6).toFixed(4)}) exceeds the live Base quote ($${(Number(expectedUsdcRaw) / 1e6).toFixed(4)}). Lower your Min Receive slightly.`,
        },
        { status: 400 }
      );
    }
    const minUsdcOutRaw = userMinUsdcRaw > defaultMinUsdcOutRaw ? userMinUsdcRaw : defaultMinUsdcOutRaw;

    const desiredMaxFee =
      (expectedUsdcRaw * 25n) / 10_000n > 1_000n ? (expectedUsdcRaw * 25n) / 10_000n : 1_000n;
    const maxFeeRaw = desiredMaxFee < minUsdcOutRaw ? desiredMaxFee : minUsdcOutRaw - 1n;

    const rawSellCallData = encodeFunctionData({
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
    const sellCallData = (pxlmSuffixHex ? `${rawSellCallData}${pxlmSuffixHex}` : rawSellCallData) as Hex;

    const transactions: Array<{
      step: number;
      kind: 'approve_stock' | 'atomic_sell';
      label: string;
      to: Address;
      data: Hex;
    }> = [];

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
      minUsdcOut: Number(minUsdcOutRaw) / 1e6,
      needsApproval: currentAllowance < stockAmountRaw,
      exactApprovalOnly: true,
      autoXlmDelivery,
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
