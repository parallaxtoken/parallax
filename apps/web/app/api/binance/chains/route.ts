import { NextResponse } from 'next/server';
import { SignedClient } from '@parallax/binance';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

/**
 * Live authenticated Binance Web3 REST API diagnostic endpoint.
 * Calls GET /build/api/v1/dex/aggregator/supported/chain and /balance/supported/chain
 * from Singapore (sin1) to verify live HMAC-SHA256 credentials and multi-chain coverage.
 */
export async function GET() {
  const apiKey = process.env.BINANCE_WEB3_API_KEY;
  const secretKey = process.env.BINANCE_WEB3_SECRET_KEY;
  if (!apiKey || !secretKey) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        error: 'BINANCE_WEB3_API_KEY or BINANCE_WEB3_SECRET_KEY is not set in server environment.',
      },
      { status: 503 }
    );
  }

  const client = new SignedClient({
    apiKey,
    secretKey,
    origin: process.env.BINANCE_WEB3_ORIGIN,
  });

  const [agg, wallet] = await Promise.all([
    client.supportedAggregatorChains(),
    client.supportedWalletChains(),
  ]);

  return NextResponse.json(
    {
      ok: agg.ok || wallet.ok,
      configured: true,
      aggregator: agg.ok
        ? { ok: true, count: agg.data.length, latencyMs: agg.latencyMs, chains: agg.data }
        : { ok: false, degraded: 'degraded' in agg ? agg.degraded : { kind: 'NOT_FOUND' }, latencyMs: agg.latencyMs },
      wallet: wallet.ok
        ? { ok: true, count: wallet.data.length, latencyMs: wallet.latencyMs, chains: wallet.data }
        : { ok: false, degraded: 'degraded' in wallet ? wallet.degraded : { kind: 'NOT_FOUND' }, latencyMs: wallet.latencyMs },
    },
    { status: agg.ok || wallet.ok ? 200 : 502 }
  );
}
