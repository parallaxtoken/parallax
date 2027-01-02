import { handleSchedule } from '@vercel/schedules';
import { runDuePlans } from '@/lib/server/agentVault/keeper';

export const dynamic = 'force-dynamic';

/**
 * Hourly auto-invest keeper, Stellar Testnet. A private function: only Vercel's scheduler
 * can invoke it (see `schedules` in vercel.json). It submits `run_plan` for each due plan,
 * paying the network fee from the keeper account in AGENT_KEEPER_SECRET.
 *
 * Safe to run twice: the contract moves `next_run_at` forward on each purchase, so a
 * repeated or overlapping run is refused in simulation and submits nothing.
 */
export const POST = handleSchedule(async (metadata) => {
  const secret = process.env.AGENT_KEEPER_SECRET?.trim();
  const report = await runDuePlans({ keeperSecret: secret || undefined });
  const counts: Record<string, number> = {};
  for (const p of report.plans) counts[p.state] = (counts[p.state] ?? 0) + 1;
  console.log(
    JSON.stringify({
      keeper: 'agent-plan-keeper',
      executionId: metadata.executionId,
      scheduledAt: metadata.scheduledAt.toISOString(),
      mode: report.mode,
      owners: report.ownersChecked,
      counts,
      submitted: report.plans.filter((p) => p.txHash).map((p) => ({ owner: p.owner, planId: p.planId, tx: p.txHash })),
      problems: report.plans.filter((p) => p.state === 'failed' || p.state === 'refused' || p.state === 'fee_above_ceiling').map((p) => ({ planId: p.planId, state: p.state, detail: p.detail })),
    }),
  );
  if (report.plans.some((p) => p.state === 'failed')) throw new Error('A due plan failed to run; see the log line above.');
});
