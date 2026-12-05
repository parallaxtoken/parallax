import Link from 'next/link';
import { Pen, Scale, ExternalLink } from 'lucide-react';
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
            Buy tokenized stocks non-custodially across Solana, Binance (BSC), Base, and X Layer directly from the Shelf.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/app"
              className="rounded-[var(--radius-capsule)] bg-ink px-6 py-3 font-medium text-paper transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-lift)]"
            >
              Open Shelf
            </Link>
            <a
              href="https://github.com/parallaxtoken/parallax"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-[var(--radius-capsule)] border border-rule bg-paper-3 px-6 py-3 font-medium transition hover:-translate-y-0.5"
            >
              Docs <ExternalLink className="size-4" />
            </a>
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
    </>
  );
}
