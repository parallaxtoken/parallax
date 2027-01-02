/**
 * Recounts Parallax protocol usage directly from Stellar RPC `getEvents`
 * using the exact same decoder, team-wallet exclusion list, and aggregation
 * logic as `/app/usage`.
 *
 * Usage:
 *   pnpm exec tsx scripts/recount_usage.ts
 *   pnpm exec tsx scripts/recount_usage.ts --json
 *   pnpm exec tsx scripts/recount_usage.ts --rpc https://mainnet.sorobanrpc.com --start-ledger 66200000
 */
import * as usageModule from '../apps/web/lib/usage';

const usage =
  (usageModule as unknown as { default?: typeof usageModule }).default ?? usageModule;
const {
  DEFAULT_PARALLAX_CCTP_ENTRY_ID,
  DEFAULT_STELLAR_MAINNET_RPC,
  fetchParallaxUsage,
} = usage;

function readFlag(args: readonly string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const rpcUrl =
    readFlag(args, '--rpc') ??
    process.env.STELLAR_MAINNET_RPC_URL ??
    DEFAULT_STELLAR_MAINNET_RPC;
  const contractId =
    readFlag(args, '--contract') ??
    process.env.NEXT_PUBLIC_PARALLAX_CCTP_ENTRY_ID ??
    DEFAULT_PARALLAX_CCTP_ENTRY_ID;
  const startLedgerRaw = readFlag(args, '--start-ledger');
  const startLedger =
    startLedgerRaw !== undefined && /^\d+$/.test(startLedgerRaw)
      ? Number(startLedgerRaw)
      : undefined;

  const report = await fetchParallaxUsage({
    rpcUrl,
    contractId,
    startLedger,
  });

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log('Parallax Protocol Usage Recount (Stellar RPC getEvents)');
  console.log('=======================================================');
  console.log(`Contract:            ${report.meta.contractId}`);
  console.log(`RPC:                 ${report.meta.rpcUrl}`);
  console.log(
    `Ledger window:       ${report.meta.startLedger}..${report.meta.latestLedger} (oldest available: ${report.meta.oldestLedger})`
  );
  console.log(
    `Scan stats:          ${report.meta.pagesScanned} pages, ${report.meta.rawEventsScanned} raw events${report.meta.truncated ? ' (TRUNCATED)' : ''}`
  );
  console.log('');
  console.log(`Distinct wallets:    ${report.distinctWallets}`);
  console.log(`Completed purchases: ${report.completedPurchases}`);
  console.log(
    `USDC value (gross):  $${report.totalUsdc} (${report.totalUsdcStroops} stroops)`
  );
  console.log(
    `USDC value (net):    $${report.netBurnedUsdc} (${report.netBurnedUsdcStroops} stroops)`
  );

  if (report.byTicker.length > 0) {
    console.log('');
    console.log('By ticker:');
    for (const row of report.byTicker) {
      console.log(
        `  - ${row.ticker}: ${row.purchases} purchases, ${row.distinctWallets} wallets, $${row.totalUsdc} USDC`
      );
    }
  }

  console.log('');
  console.log(
    `Excluded team activity: ${report.excludedTeam.purchases} purchases, $${report.excludedTeam.totalUsdc} USDC across ${report.excludedTeam.activeTeamWallets}/${report.excludedTeam.walletCount} team wallets`
  );
  for (const w of report.excludedTeam.wallets) {
    console.log(`  - ${w.address} (${w.label})`);
  }
}

main().catch((err) => {
  console.error('Failed to recount Parallax usage:', err);
  process.exit(1);
});
