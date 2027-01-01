import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { venuesFor } from '@parallax/registry';
import { TradePanel } from '@/components/TradePanel';
import { TickerIcon } from '@/components/TickerIcon';
import { stockRows } from '@/lib/server/stocks';

export const revalidate = 300;
export const preferredRegion = ['sin1', 'hkg1'];

const clean = (raw: string) => decodeURIComponent(raw).toUpperCase();

export async function generateMetadata({ params }: { params: Promise<{ ticker: string }> }) {
  return { title: clean((await params).ticker) };
}

export default async function TickerPage({ params }: { params: Promise<{ ticker: string }> }) {
  const ticker = clean((await params).ticker);
  if (venuesFor(ticker).length === 0) notFound();
  const [stock] = await stockRows([ticker]);

  return (
    <div className="mx-auto w-[min(420px,calc(100%-24px))] pb-10 pt-14 sm:pt-8">
      <header className="mb-11 flex items-center justify-center gap-3 sm:mb-4">
        <TickerIcon src={stock!.icon} ticker={ticker} size={44} />
        <h1 className="h2">{ticker}</h1>
      </header>
      {/* The chosen network comes from the address, which is only known in the browser. */}
      <Suspense fallback={<div className="skeleton h-[420px] rounded-[var(--radius-card)]" />}>
        <TradePanel ticker={ticker} venues={stock!.venues} />
      </Suspense>
    </div>
  );
}
