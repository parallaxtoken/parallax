import Link from 'next/link';
import { Pen, Scale, ArrowRight, Globe, Layers, BarChart3 } from 'lucide-react';
import { BalanceArtifact } from '@/components/hero/BalanceArtifact';
import { LiveShelfStrip } from '@/components/LiveShelfStrip';

export const revalidate = 60;

const TOKEN = 'inline-grid size-[0.78em] translate-y-[0.06em] place-items-center rounded-full align-baseline';

export default async function Landing() {
  return (
    <>
      {/* 1. Hero */}
      <section className="relative mx-auto w-[min(1180px,calc(100%-24px))] pb-14 pt-12 md:pt-16">
        <div className="relative z-10 min-[1024px]:w-[54%]">
          <h1 className="display">
            Sign{' '}
            <span className={`${TOKEN} bg-unit text-white glow-unit`} aria-hidden>
              <Pen className="size-[52%]" strokeWidth={2.4} />
            </span>{' '}
            once.
            <br />
            <span className="text-graphite">
              Own the{' '}
              <span className={`${TOKEN} bg-net text-white glow-net`} aria-hidden>
                <Scale className="size-[52%]" strokeWidth={2.4} />
              </span>{' '}
              <em className="font-serif font-medium not-italic italic text-ink">share</em>.
            </span>
          </h1>
          <p className="mt-6 max-w-[36rem] text-[1.05rem] text-graphite">
            Compare tokenized stocks by real shares across issuers, or burn Stellar USDC / XLM to receive real stocks directly into your Solana, BSC, or Base wallet. Non-custodial end to end.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/app"
              className="rounded-[var(--radius-capsule)] bg-ink px-6 py-3 font-medium text-paper transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
            >
              Open Shelf
            </Link>
            <Link
              href="/app/bridge"
              className="inline-flex items-center gap-2 rounded-[var(--radius-capsule)] border border-rule bg-paper-3 px-6 py-3 font-medium transition hover:-translate-y-0.5"
            >
              Cross-Chain Buy <ArrowRight className="size-4" />
            </Link>
          </div>
          <ol className="mt-8 flex flex-wrap gap-3 text-sm">
            {['Pick a stock', 'Select network & wallet', 'Receive real shares'].map((t, i) => (
              <li
                key={t}
                className="flex items-center gap-2 rounded-full bg-paper-3 py-1.5 pl-1.5 pr-4 shadow-[var(--shadow-lift)]"
              >
                <span className="grid size-7 place-items-center rounded-full bg-ink font-mono text-xs text-paper">
                  {i + 1}
                </span>
                {t}
              </li>
            ))}
          </ol>
        </div>
        <BalanceArtifact className="pointer-events-none z-0 mx-auto mt-10 block w-[88%] max-w-[540px] min-[640px]:w-[80%] min-[1024px]:absolute min-[1024px]:right-0 min-[1024px]:top-4 min-[1024px]:mt-0 min-[1024px]:w-[42%]" />
      </section>

      {/* 2. Live Shelf Strip */}
      <section className="mx-auto w-[min(1180px,calc(100%-24px))] py-8" aria-labelledby="strip">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="strip" className="font-mono text-xs uppercase tracking-widest text-graphite">
            Live Market Shelf
          </h2>
          <Link href="/app" className="text-sm font-medium text-ink underline underline-offset-4">
            View all stocks →
          </Link>
        </div>
        <LiveShelfStrip />
      </section>

      {/* 3. Three Core Modes */}
      <section className="mx-auto w-[min(1180px,calc(100%-24px))] py-12" aria-label="Core workflows">
        <div className="grid gap-4 md:grid-cols-3">
          <Link
            href="/app"
            className="group rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
          >
            <div className="flex items-center justify-between">
              <BarChart3 className="size-5 text-unit" />
              <span className="rounded-full bg-net/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-net">
                Live
              </span>
            </div>
            <h3 className="mt-4 font-display text-lg font-semibold">The Shelf</h3>
            <p className="mt-1.5 text-sm text-graphite">
              Live share comparison across Ondo, bStocks, and xStocks with 7-day weighing charts.
            </p>
          </Link>

          <Link
            href="/app/bridge"
            className="group rounded-[var(--radius-card)] border border-rule bg-paper-3 p-6 transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
          >
            <div className="flex items-center justify-between">
              <Globe className="size-5 text-net" />
              <span className="rounded-full bg-net/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-net">
                Non-Custodial
              </span>
            </div>
            <h3 className="mt-4 font-display text-lg font-semibold">Cross-Chain Buy</h3>
            <p className="mt-1.5 text-sm text-graphite">
              Burn Stellar USDC or XLM via CCTP and receive real stocks directly in your Solana, BSC, or Base wallet.
            </p>
          </Link>

          <Link
            href="/app/stellar-coming-soon"
            className="group rounded-[var(--radius-card)] border border-session/40 bg-paper-3 p-6 transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
          >
            <div className="flex items-center justify-between">
              <Layers className="size-5 text-session" />
              <span className="rounded-full bg-session/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-session">
                Coming Soon
              </span>
            </div>
            <h3 className="mt-4 font-display text-lg font-semibold">Native on Stellar</h3>
            <p className="mt-1.5 text-sm text-graphite">
              Native and pegged 1:1 tokenized equities directly on Stellar Soroban. View the roadmap.
            </p>
          </Link>
        </div>
      </section>
    </>
  );
}
