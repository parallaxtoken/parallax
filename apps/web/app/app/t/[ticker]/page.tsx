import { notFound } from 'next/navigation';
import { PublicRwaClient } from '@parallax/binance';
import { wrappersFor } from '@parallax/registry';
import { ShelfTable } from '@/components/ShelfTable';
import { TradePanel } from '@/components/TradePanel';
import { WeighingChart } from '@/components/WeighingChart';
import { TickerIcon } from '@/components/TickerIcon';
import { ScrollReveal } from '@/components/Motion';
import { getShelf } from '@/lib/server/shelf';

export const revalidate = 20;
export const preferredRegion = ['sin1', 'hkg1'];

const rwa = new PublicRwaClient({ origin: process.env.BINANCE_API_ORIGIN });

export async function generateMetadata({ params }: { params: Promise<{ ticker: string }> }) {
  const { ticker } = await params;
  return { title: ticker.toUpperCase() };
}

export default async function TickerPage({ params }: { params: Promise<{ ticker: string }> }) {
  const { ticker: raw } = await params;
  const ticker = raw.toUpperCase();
  const ws = wrappersFor(ticker);
  if (ws.length === 0) notFound();
  const [shelf, meta] = await Promise.all([getShelf(ticker, 50).catch(() => null), rwa.meta(ws[0]!.token)]);
  const m = meta.ok ? meta.data : null;

  return (
    <div className="mx-auto w-[min(1180px,calc(100%-24px))] py-10">
      <ScrollReveal immediate y={14}>
        <header className="flex flex-wrap items-center gap-4">
          <TickerIcon src={m?.iconUrl ?? null} ticker={ticker} size={56} />
          <div>
            <h1 className="h2">{ticker}</h1>
            <p className="text-graphite">{m?.companyName ?? 'Tokenized equity'}{m?.industry ? `, ${m.industry}` : ''}</p>
          </div>
        </header>
      </ScrollReveal>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1.5fr_1fr]">
        <div>
          <ScrollReveal immediate delay={0.06} y={18}>
            <section aria-labelledby="shelf" className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]">
              <h2 id="shelf" className="font-display text-xl font-semibold">Weighed in shares</h2>
              {shelf ? <ShelfTable shelf={shelf} /> : <p className="mt-3 rounded-[14px] bg-gross/10 p-3 text-sm" role="alert">The shelf could not be read. A data source is unreachable; this is not an empty market.</p>}
            </section>
          </ScrollReveal>
        </div>
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <ScrollReveal immediate delay={0.12} y={18}>
            <TradePanel ticker={ticker} bookDeployed={Boolean(process.env.NEXT_PUBLIC_PARALLAXBOOK)} />
          </ScrollReveal>
        </aside>
      </div>

      <ScrollReveal y={22}>
        <section aria-labelledby="chart" className="mt-8 rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]">
          <h2 id="chart" className="font-display text-xl font-semibold">The weighing chart</h2>
          <p className="mb-3 text-sm text-graphite">USD per share for each wrapper, last 7 days, hourly.</p>
          <WeighingChart ticker={ticker} />
        </section>
      </ScrollReveal>
    </div>
  );
}
