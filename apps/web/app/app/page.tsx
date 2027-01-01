import { PublicRwaClient } from '@parallax/binance';
import { ORDERABLE_TICKERS, wrappersFor } from '@parallax/registry';
import { ShelfBrowser, type ShelfRowData } from '@/components/ShelfBrowser';
import { fetchRobinhoodAssetsMap } from '@/lib/server/robinhood';
import { fallbackLogo, venueListings } from '@/lib/server/venuePrices';

export const revalidate = 30;
export const preferredRegion = ['sin1', 'hkg1'];
export const metadata = { title: 'Shelf' };

const rwa = new PublicRwaClient({ origin: process.env.BINANCE_API_ORIGIN });

export default async function ShelfPage() {
  const rhAssets = await fetchRobinhoodAssetsMap();
  const rows: ShelfRowData[] = await Promise.all(
    ORDERABLE_TICKERS.map(async (ticker): Promise<ShelfRowData> => {
      const first = wrappersFor(ticker)[0];
      const meta = first ? await rwa.meta(first.token).catch(() => null) : null;
      const m = meta && meta.ok ? meta.data : null;
      const rh = rhAssets.get(ticker);
      return {
        ticker,
        name: m?.companyName ?? rh?.tokenName.split('•')[0]?.trim() ?? ticker,
        icon: m?.iconUrl ?? rh?.logoUrl ?? (await fallbackLogo(ticker)),
        venues: await venueListings(ticker),
      };
    }),
  );
  // Stocks listed on the most platforms first.
  rows.sort((a, b) => b.venues.length - a.venues.length || a.ticker.localeCompare(b.ticker));

  return (
    <div className="mx-auto w-[min(1180px,calc(100%-24px))] py-10">
      <h1 className="h2">The Shelf</h1>
      <div className="mt-6">
        <ShelfBrowser rows={rows} />
      </div>
    </div>
  );
}
