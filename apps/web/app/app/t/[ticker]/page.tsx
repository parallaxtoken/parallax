import { notFound } from 'next/navigation';
import { PublicRwaClient } from '@parallax/binance';
import { venuesFor, wrappersFor } from '@parallax/registry';
import { TradePanel } from '@/components/TradePanel';
import { TickerIcon } from '@/components/TickerIcon';
import { fetchRobinhoodAsset } from '@/lib/server/robinhood';
import { fallbackLogo, venueListings } from '@/lib/server/venuePrices';

export const revalidate = 20;
export const preferredRegion = ['sin1', 'hkg1'];

const rwa = new PublicRwaClient({ origin: process.env.BINANCE_API_ORIGIN });

export async function generateMetadata({ params }: { params: Promise<{ ticker: string }> }) {
  const { ticker } = await params;
  return { title: ticker.toUpperCase() };
}

export default async function TickerPage({ params }: { params: Promise<{ ticker: string }> }) {
  const { ticker: raw } = await params;
  const ticker = decodeURIComponent(raw).toUpperCase();
  if (venuesFor(ticker).length === 0) notFound();
  const first = wrappersFor(ticker)[0];
  const [meta, rhAsset, venues] = await Promise.all([
    first ? rwa.meta(first.token).catch(() => null) : null,
    fetchRobinhoodAsset(ticker),
    venueListings(ticker),
  ]);
  const icon = (meta?.ok ? meta.data.iconUrl : null) ?? rhAsset?.logoUrl ?? (await fallbackLogo(ticker));

  return (
    <div className="mx-auto w-[min(460px,calc(100%-24px))] py-10">
      <header className="mb-5 flex items-center justify-center gap-3">
        <TickerIcon src={icon} ticker={ticker} size={44} />
        <h1 className="h2">{ticker}</h1>
      </header>
      <TradePanel ticker={ticker} venues={venues} />
    </div>
  );
}
