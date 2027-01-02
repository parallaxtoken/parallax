// Runs due Parallax Agent auto-invest plans on Stellar Testnet.
//
//   pnpm exec tsx scripts/agent/run_plans.ts                 # dry run: lists plans, simulates due ones
//   pnpm exec tsx scripts/agent/run_plans.ts --live          # submits due plans; needs AGENT_KEEPER_SECRET
//   ... --owner G...                                         # also check this owner (repeatable)
//
// AGENT_KEEPER_SECRET is a funded Stellar Testnet secret key that pays the network fee.
// It is read from the environment and never printed. The plan fixes everything but
// Circle's current forwarding fee, which the contract caps at the plan's ceiling.
import * as keeperModule from '../../apps/web/lib/server/agentVault/keeper';

// apps/web is CommonJS to tsx, so its exports arrive under `default`.
const { runDuePlans } = ((keeperModule as { default?: typeof keeperModule }).default ?? keeperModule);

const args = process.argv.slice(2);
const live = args.includes('--live');
const owners = args.flatMap((a, i) => (a === '--owner' && args[i + 1] ? [args[i + 1]!] : []));
const secret = process.env.AGENT_KEEPER_SECRET?.trim();

if (live && !secret) {
  console.error('--live needs AGENT_KEEPER_SECRET (a funded Stellar Testnet secret key).');
  process.exit(2);
}

const report = await runDuePlans({ keeperSecret: live ? secret : undefined, owners });
console.log(`mode ${report.mode}${report.keeper ? ` as ${report.keeper}` : ''}; ${report.ownersChecked} owner(s) checked`);
for (const p of report.plans) {
  const when = new Date(p.nextRunAt * 1000).toISOString();
  console.log(`${p.state.padEnd(18)} plan ${p.planId} of ${p.owner.slice(0, 6)}… ${p.amountUsdc} USDC ${p.ticker}, next ${when}${p.detail ? ` (${p.detail})` : ''}${p.txHash ? ` tx ${p.txHash}` : ''}`);
}
if (report.plans.some((p) => p.state === 'failed')) process.exit(1);
