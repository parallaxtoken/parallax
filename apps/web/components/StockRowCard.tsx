import Link from 'next/link';
import type { OrderVenue } from '@parallax/registry';
import type { StockRow } from '@/lib/server/stocks';
import { ChainLogo } from './NetworkSelect';
import { TickerIcon } from './TickerIcon';

/** One stock and its networks; each logo opens the trade box there. `venue` is the shelf filter, which Buy and Sell keep. */
export function StockRowCard({ stock, venue = null }: { stock: StockRow; venue?: OrderVenue | null }) {
  const suffix = venue ? `?venue=${venue}` : '';
  return (
    <li className="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 rounded-[var(--radius-card)] border border-rule bg-paper-3 p-4 transition hover:border-net/50">
      <TickerIcon src={stock.icon} ticker={stock.ticker} />
      <span className="min-w-0">
        <Link href={`/app/t/${stock.ticker}${suffix}`} className="font-display text-lg font-semibold hover:text-net">
          {stock.ticker}
        </Link>
        <span className="mt-1 flex items-center gap-1.5">
          {stock.venues.map((v) => (
            <Link
              key={v.id}
              href={`/app/t/${stock.ticker}?venue=${v.id}`}
              aria-label={`${stock.ticker} on ${v.label}`}
              title={v.label}
              className="rounded-full transition hover:scale-110"
            >
              <ChainLogo id={v.id} className="size-6" />
            </Link>
          ))}
        </span>
      </span>
      <span className="flex gap-2">
        <Link
          href={`/app/t/${stock.ticker}${suffix}`}
          aria-label={`Buy ${stock.ticker}`}
          className="rounded-xl bg-net px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
        >
          Buy
        </Link>
        <Link
          href={`/app/t/${stock.ticker}?${venue ? `venue=${venue}&` : ''}side=sell`}
          aria-label={`Sell ${stock.ticker}`}
          className="rounded-xl border border-rule bg-paper px-4 py-2 text-xs font-semibold text-ink hover:border-net"
        >
          Sell
        </Link>
      </span>
    </li>
  );
}
