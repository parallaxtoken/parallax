import { NextResponse } from 'next/server';
import { registerSignedDeliveryIntent } from '@/lib/server/settler';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

/**
 * Verifies a SEP-53 Ed25519 signature from the user's Stellar wallet and stores the
 * bound destination wallet intent before the Soroban CCTP V2 burn is submitted.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      message?: string;
      signatureBase64?: string;
      signerAddress?: string;
    };
    const res = await registerSignedDeliveryIntent({
      message: body.message ?? '',
      signatureBase64: body.signatureBase64 ?? '',
      signerAddress: body.signerAddress ?? '',
    });
    return NextResponse.json(res.body, { status: res.status });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to register signed intent.' },
      { status: 500 }
    );
  }
}
