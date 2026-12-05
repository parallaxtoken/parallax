import { NextResponse } from 'next/server';
import { CCTP_DOMAIN, STELLAR_MAINNET_CCTP } from '@parallax/registry';
import { acquireIrisBudget } from '@/lib/server/iris';

export const dynamic = 'force-dynamic';

/**
 * Xebra-style pre-flight health check for Circle CCTP V2 Iris API + shared Convex irisBudget.
 * Blocks new Mainnet burns if Circle's fee quote or attestation service is unhealthy.
 */
export async function GET() {
  const budget = await acquireIrisBudget(1);
  if (!budget.allowed) {
    return NextResponse.json(
      {
        ok: false,
        healthy: false,
        reason: 'Circle Iris rate budget exhausted; retry shortly.',
        retryAfterMs: budget.retryAfterMs,
        budgetSource: budget.source,
      },
      { status: 429 }
    );
  }

  let baseFeeStatus: { ok: boolean; status: number; sample?: unknown } = { ok: false, status: 0 };
  try {
    const url = `${STELLAR_MAINNET_CCTP.irisApiBase}/v2/burn/USDC/fees/${CCTP_DOMAIN.stellar}/${CCTP_DOMAIN.base}?forward=true`;
    const res = await fetch(url, { signal: AbortSignal.timeout(6_000) });
    let sample: unknown = null;
    if (res.ok) {
      sample = await res.json();
    }
    baseFeeStatus = { ok: res.ok, status: res.status, sample };
  } catch {
    baseFeeStatus = { ok: false, status: 0 };
  }

  const isMainnet = process.env.NEXT_PUBLIC_STELLAR_NETWORK === 'mainnet';
  const healthy = isMainnet ? baseFeeStatus.ok : true;

  return NextResponse.json({
    ok: true,
    healthy,
    network: isMainnet ? 'mainnet' : 'testnet',
    budget: {
      source: budget.source,
      remainingPerSec: budget.remaining,
      convexBacked: budget.source === 'convex',
    },
    circleIris: {
      endpoint: STELLAR_MAINNET_CCTP.irisApiBase,
      stellarToBaseQuoteOk: baseFeeStatus.ok,
      httpStatus: baseFeeStatus.status,
      sample: baseFeeStatus.sample,
    },
  });
}
