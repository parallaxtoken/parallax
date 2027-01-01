import { ORDERABLE_TICKERS } from '@parallax/registry';
import { ShelfBrowser } from '@/components/ShelfBrowser';
import { stockRows } from '@/lib/server/stocks';

export const revalidate = 300;
export const preferredRegion = ['sin1', 'hkg1'];
export const metadata = { title: 'Shelf' };

export default async function ShelfPage() {
  const rows = await stockRows(ORDERABLE_TICKERS);
  // Stocks on the most networks first.
  rows.sort((a, b) => b.venues.length - a.venues.length || a.ticker.localeCompare(b.ticker));

  return (
    <div className="mx-auto w-[min(1180px,calc(100%-24px))] pb-10 pt-14 sm:pt-10">
      <h1 className="h2 text-center">The Shelf</h1>
      <div className="mt-10 sm:mt-6">
        <ShelfBrowser rows={rows} />
      </div>
    </div>
  );
}
