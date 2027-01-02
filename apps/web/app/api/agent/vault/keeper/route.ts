import { NextResponse } from 'next/server';
import { runDuePlans } from '@/lib/server/agentVault/keeper';

export const dynamic = 'force-dynamic';

/**
 * Auto-invest plan keeper status, Stellar Testnet. Always a dry run: it lists each plan
 * and whether it is due, and checks due plans with a simulation. It never signs.
 * Plans are run hourly by the private scheduled function `/api/agent/vault/keeper/run`
 * (schedule `agent-plan-keeper` in vercel.json), or by `scripts/agent/run_plans.ts`.
 */
export async function GET() {
  try {
    return NextResponse.json(await runDuePlans(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: `Stellar Testnet did not answer: ${(e as Error).message}` }, { status: 502 });
  }
}
