import { NextResponse } from 'next/server';
import {
  FLAGSHIP_STOCK_TICKERS,
  SOLANA_USDC_MINT,
  SOLANA_VERIFIED_XSTOCKS,
  encodeSolanaRecipient32,
  type FlagshipStockTicker,
} from '@parallax/registry';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

interface SwapRequestBody {
  ticker?: string;
  usdcAmount?: number;
  userPublicKey?: string;
  slippageBps?: number;
}

/**
 * Solana Option B: Live Jupiter Swap v1 transaction builder (USDC -> verified xStock).
 * Non-custodial: builds an unsigned VersionedTransaction for the user's own Phantom/Solflare
 * wallet to sign once CCTP-minted USDC arrives on Solana ($0 Solana program rent).
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as SwapRequestBody;
    const rawTicker = (body.ticker ?? '').trim().toUpperCase();
    if (!(FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(rawTicker)) {
      return NextResponse.json(
        { ok: false, error: `Unsupported ticker "${rawTicker}". Supported: ${FLAGSHIP_STOCK_TICKERS.join(', ')}` },
        { status: 400 }
      );
    }

    const ticker = rawTicker as FlagshipStockTicker;
    const spec = SOLANA_VERIFIED_XSTOCKS[ticker];
    const usdcAmount = Number(body.usdcAmount);
    if (!Number.isFinite(usdcAmount) || usdcAmount <= 0 || usdcAmount > 1_000_000) {
      return NextResponse.json({ ok: false, error: 'Enter a valid USDC amount (> 0).' }, { status: 400 });
    }

    const userPublicKey = (body.userPublicKey ?? '').trim();
    if (!userPublicKey) {
      return NextResponse.json({ ok: false, error: 'Solana userPublicKey is required.' }, { status: 400 });
    }
    try {
      encodeSolanaRecipient32(userPublicKey);
    } catch {
      return NextResponse.json({ ok: false, error: 'Invalid Solana Base58 wallet address.' }, { status: 400 });
    }

    const slippageBps = Math.min(500, Math.max(10, Math.round(Number(body.slippageBps ?? 100))));
    const amountRaw = Math.round(usdcAmount * 1_000_000); // USDC has 6 decimals on Solana
    const jupiterFallbackUrl = `https://jup.ag/swap/USDC-${spec.mint}`;

    const jupKey = process.env.JUPITER_API_KEY;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(jupKey ? { 'x-api-key': jupKey } : {}),
    };

    // 1. Live Jupiter Quote (USDC -> verified xStock)
    const quoteUrl =
      `https://api.jup.ag/swap/v1/quote?inputMint=${SOLANA_USDC_MINT}` +
      `&outputMint=${spec.mint}&amount=${amountRaw}&slippageBps=${slippageBps}`;

    const quoteRes = await fetch(quoteUrl, {
      headers,
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    });

    if (!quoteRes.ok) {
      const txt = await quoteRes.text().catch(() => '');
      return NextResponse.json(
        {
          ok: false,
          error: `Jupiter quote unavailable (${quoteRes.status})${txt ? `: ${txt.slice(0, 140)}` : ''}`,
          jupiterFallbackUrl,
        },
        { status: 502 }
      );
    }

    const quoteResponse = (await quoteRes.json()) as {
      outAmount?: string;
      otherAmountThreshold?: string;
      priceImpactPct?: string;
    };

    // 2. Build unsigned VersionedTransaction for user's Solana wallet
    const swapRes = await fetch('https://api.jup.ag/swap/v1/swap', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quoteResponse,
        userPublicKey,
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
        prioritizationFeeLamports: 'auto',
      }),
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    });

    if (!swapRes.ok) {
      const txt = await swapRes.text().catch(() => '');
      return NextResponse.json(
        {
          ok: false,
          error: `Jupiter swap build failed (${swapRes.status})${txt ? `: ${txt.slice(0, 140)}` : ''}`,
          jupiterFallbackUrl,
        },
        { status: 502 }
      );
    }

    const swapJson = (await swapRes.json()) as { swapTransaction?: string };
    if (!swapJson.swapTransaction) {
      return NextResponse.json(
        { ok: false, error: 'Jupiter did not return a serialized swapTransaction.', jupiterFallbackUrl },
        { status: 502 }
      );
    }

    const outScale = 10 ** spec.decimals;
    const expectedOutTokens = Number(quoteResponse.outAmount ?? 0) / outScale;
    const minOutTokens = Number(quoteResponse.otherAmountThreshold ?? 0) / outScale;

    return NextResponse.json({
      ok: true,
      ticker,
      outputSymbol: spec.symbol,
      outputMint: spec.mint,
      inAmountUsdc: usdcAmount,
      expectedOutTokens,
      minOutTokens,
      slippageBps,
      priceImpactPct: quoteResponse.priceImpactPct ? Number(quoteResponse.priceImpactPct) : null,
      swapTransactionBase64: swapJson.swapTransaction,
      jupiterFallbackUrl,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Jupiter swap request failed.' },
      { status: 500 }
    );
  }
}
