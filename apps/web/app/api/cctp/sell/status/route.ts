import { NextResponse } from 'next/server';
import { payoutState } from '@/lib/server/payout';

export const preferredRegion = ['sin1', 'hkg1'];
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const deposit = (sp.get('deposit') ?? '').trim();
  const txHash = (sp.get('txHash') ?? '').trim();
  if (
    !/^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(deposit) ||
    !/^(0x[0-9a-fA-F]{64}|[1-9A-HJ-NP-Za-km-z]{80,90})$/.test(txHash)
  ) {
    return NextResponse.json({ ok: false, error: 'deposit and txHash are required.' }, { status: 400 });
  }
  return NextResponse.json({ ok: true, ...(await payoutState(deposit, txHash)) });
}
