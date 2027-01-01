import { NextResponse } from 'next/server';
import { isRobinhoodBlocked } from '@/lib/server/region';
import { getSettlerReadiness, settleCrossChainStockTx } from '@/lib/server/settler';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Returns public settler addresses and live gas readiness (never exposes private keys). */
export async function GET() {
  const readiness = await getSettlerReadiness();
  return NextResponse.json(readiness);
}

/**
 * Trustless CCTP V2 auto-settlement endpoint.
 * Accepts `{ txHash }` only; verifies the Stellar Mainnet transaction, signed Memo.hash
 * user recipient, and Circle Iris Mainnet attestation before delivering real stock tokens.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      txHash?: string;
      signedIntent?: { message: string; signatureBase64: string; signerAddress: string };
    };
    const txHash = (body.txHash ?? '').trim();
    const res = await settleCrossChainStockTx(txHash, body.signedIntent, {
      robinhoodBlocked: isRobinhoodBlocked(req.headers),
    });
    return NextResponse.json(res.body, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        state: 'ERROR',
        error: err instanceof Error ? err.message : 'Failed to process auto-settlement request.',
      },
      { status: 500 }
    );
  }
}
