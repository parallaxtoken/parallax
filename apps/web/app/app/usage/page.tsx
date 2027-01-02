import {
  DEFAULT_PARALLAX_CCTP_ENTRY_ID,
  DEFAULT_STELLAR_MAINNET_RPC,
  fetchParallaxUsage,
  type UsageReport,
} from '@/lib/usage';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Protocol usage',
  description:
    'Live Parallax usage counted directly from ParallaxCctpEntry contract events via Stellar RPC getEvents, excluding team wallets.',
};

function shortenAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}…${address.slice(-6)}`;
}

function stellarExpertAccount(address: string): string {
  return `https://stellar.expert/explorer/public/account/${address}`;
}

function stellarExpertContract(contractId: string): string {
  return `https://stellar.expert/explorer/public/contract/${contractId}`;
}

function stellarExpertTx(txHash: string): string {
  return `https://stellar.expert/explorer/public/tx/${txHash}`;
}

export default async function UsagePage() {
  let report: UsageReport | null = null;
  let errorMessage: string | null = null;

  try {
    report = await fetchParallaxUsage({
      rpcUrl: process.env.STELLAR_MAINNET_RPC_URL ?? DEFAULT_STELLAR_MAINNET_RPC,
      contractId:
        process.env.NEXT_PUBLIC_PARALLAX_CCTP_ENTRY_ID ??
        DEFAULT_PARALLAX_CCTP_ENTRY_ID,
    });
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : 'Unable to query Stellar RPC';
  }

  return (
    <div className="mx-auto w-[min(1180px,calc(100%-24px))] py-10">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <div>
          <h1 className="h2">Protocol usage</h1>
          <p className="mt-3 max-w-2xl text-graphite">
            Distinct wallets, completed purchases, and USDC volume counted directly from{' '}
            <code className="font-mono text-xs">ParallaxCctpEntry</code> contract events via
            Stellar RPC <code className="font-mono text-xs">getEvents</code>. Team wallets
            listed below are excluded.
          </p>
        </div>
      </div>

      {errorMessage || !report ? (
        <div
          role="alert"
          className="mt-8 rounded-[var(--radius-card)] border border-rule bg-gross/10 p-6"
        >
          <p className="font-medium">Unable to load Stellar RPC usage events.</p>
          <p className="mt-1 text-sm text-graphite">{errorMessage}</p>
        </div>
      ) : (
        <div className="mt-8 grid gap-6">
          <section
            aria-label="Public usage totals"
            className="grid gap-4 sm:grid-cols-3"
          >
            <div className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]">
              <p className="text-xs uppercase tracking-wide text-graphite">
                Distinct wallets
              </p>
              <p className="mt-2 font-display text-4xl font-semibold num">
                {report.distinctWallets.toLocaleString('en-US')}
              </p>
              <p className="mt-1 text-xs text-graphite">
                Non-team Stellar accounts with ≥ 1 purchase
              </p>
            </div>

            <div className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]">
              <p className="text-xs uppercase tracking-wide text-graphite">
                Completed purchases
              </p>
              <p className="mt-2 font-display text-4xl font-semibold num">
                {report.completedPurchases.toLocaleString('en-US')}
              </p>
              <p className="mt-1 text-xs text-graphite">
                v1 &amp; v2 <code className="font-mono">CrossChainStockInitiated</code> events
              </p>
            </div>

            <div className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]">
              <p className="text-xs uppercase tracking-wide text-graphite">
                USDC value
              </p>
              <p className="mt-2 font-display text-4xl font-semibold num">
                ${report.totalUsdc}
              </p>
              <p className="mt-1 text-xs text-graphite">
                Net burned via CCTP: <span className="num">${report.netBurnedUsdc}</span>
              </p>
            </div>
          </section>

          <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]">
            <h2 className="font-display text-xl font-semibold">By ticker</h2>
            {report.byTicker.length === 0 ? (
              <p className="mt-3 text-sm text-graphite">
                No non-team purchases recorded in the current Stellar RPC event retention
                window (ledgers{' '}
                <span className="num">{report.meta.startLedger.toLocaleString('en-US')}</span>
                –<span className="num">{report.meta.latestLedger.toLocaleString('en-US')}</span>
                ).
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-rule text-xs uppercase text-graphite">
                    <tr>
                      <th className="py-2 pr-4">Ticker</th>
                      <th className="py-2 pr-4 text-right">Distinct wallets</th>
                      <th className="py-2 pr-4 text-right">Purchases</th>
                      <th className="py-2 pr-4 text-right">Gross USDC</th>
                      <th className="py-2 text-right">Net burned USDC</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {report.byTicker.map((row) => (
                      <tr key={row.ticker}>
                        <td className="py-2 pr-4 font-mono font-medium">{row.ticker}</td>
                        <td className="py-2 pr-4 text-right num">{row.distinctWallets}</td>
                        <td className="py-2 pr-4 text-right num">{row.purchases}</td>
                        <td className="py-2 pr-4 text-right num">${row.totalUsdc}</td>
                        <td className="py-2 text-right num">${row.netBurnedUsdc}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {report.recentPurchases.length > 0 && (
            <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]">
              <h2 className="font-display text-xl font-semibold">Recent purchases</h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-rule text-xs uppercase text-graphite">
                    <tr>
                      <th className="py-2 pr-4">Ledger</th>
                      <th className="py-2 pr-4">Wallet</th>
                      <th className="py-2 pr-4">Ticker</th>
                      <th className="py-2 pr-4 text-right">USDC</th>
                      <th className="py-2 text-right">Tx</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {report.recentPurchases.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 pr-4 num">{p.ledger}</td>
                        <td className="py-2 pr-4 font-mono text-xs">
                          <a
                            className="underline"
                            href={stellarExpertAccount(p.user)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {shortenAddress(p.user)}
                          </a>
                        </td>
                        <td className="py-2 pr-4 font-mono">{p.ticker}</td>
                        <td className="py-2 pr-4 text-right num">${p.amountUsdc}</td>
                        <td className="py-2 text-right font-mono text-xs">
                          {p.txHash ? (
                            <a
                              className="underline"
                              href={stellarExpertTx(p.txHash)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {shortenAddress(p.txHash)}
                            </a>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-xl font-semibold">
                Excluded team wallets ({report.excludedTeam.walletCount})
              </h2>
              <p className="text-xs text-graphite">
                Excluded activity in window:{' '}
                <span className="num">{report.excludedTeam.purchases}</span> purchases ·{' '}
                <span className="num">${report.excludedTeam.totalUsdc}</span> USDC (not
                counted above)
              </p>
            </div>
            <p className="mt-2 text-sm text-graphite">
              Defined in{' '}
              <code className="font-mono text-xs">apps/web/lib/teamWallets.ts</code> and
              filtered identically by this page and the recount script.
            </p>
            <ul className="mt-3 divide-y divide-rule text-sm">
              {report.excludedTeam.wallets.map((w) => (
                <li
                  key={w.address}
                  className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <a
                      className="font-mono text-xs font-medium underline break-all"
                      href={stellarExpertAccount(w.address)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {w.address}
                    </a>
                    <p className="text-xs text-graphite">{w.reason}</p>
                  </div>
                  <span className="shrink-0 text-xs font-medium text-graphite">
                    {w.label}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-[var(--radius-card)] border border-rule bg-paper-2 p-5 text-xs text-graphite">
            <h2 className="font-display text-sm font-semibold text-ink">
              Verify independently from Stellar RPC
            </h2>
            <p className="mt-1">
              Contract:{' '}
              <a
                className="font-mono underline break-all"
                href={stellarExpertContract(report.meta.contractId)}
                target="_blank"
                rel="noreferrer"
              >
                {report.meta.contractId}
              </a>{' '}
              · RPC: <code className="font-mono">{report.meta.rpcUrl}</code> · Ledgers:{' '}
              <span className="num">
                {report.meta.startLedger.toLocaleString('en-US')}–
                {report.meta.latestLedger.toLocaleString('en-US')}
              </span>{' '}
              ({report.meta.pagesScanned} RPC pages, {report.meta.rawEventsScanned} raw
              events scanned)
            </p>
            <p className="mt-2">
              Recount locally:{' '}
              <code className="font-mono">pnpm exec tsx scripts/recount_usage.ts</code>
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
