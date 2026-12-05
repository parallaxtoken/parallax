import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/**
 * Honest SEP-24 capability response:
 * Parallax is non-custodial and does not operate a licensed fiat/stock SEP-24 anchor.
 * All custodial deposit/withdraw rails are explicitly marked enabled: false.
 */
export async function GET() {
  return NextResponse.json(
    {
      deposit: {
        USDC: { enabled: false },
      },
      withdraw: {
        USDC: { enabled: false },
      },
      fee: { enabled: false },
      features: { account_creation: false, claimable_balances: false },
      note: 'Parallax is a non-custodial execution protocol. Custodial SEP-24 anchor deposit/withdraw is disabled.',
    },
    {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
      },
    }
  );
}

export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    },
  });
}
