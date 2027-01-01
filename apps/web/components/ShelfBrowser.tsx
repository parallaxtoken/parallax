'use client';

import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { ORDER_VENUES, ORDER_VENUE_LABELS, type OrderVenue } from '@parallax/registry';
import type { StockRow } from '@/lib/server/stocks';
import { ChainLogo } from './NetworkSelect';
import { StockRowCard } from './StockRowCard';

export function ShelfBrowser({ rows }: { rows: StockRow[] }) {
  const [q, setQ] = useState('');
  const [venue, setVenue] = useState<OrderVenue | null>(null);

  const shown = useMemo(
    () =>
      rows.filter(
        (r) =>
          `${r.ticker} ${r.name}`.toLowerCase().includes(q.trim().toLowerCase()) &&
          (!venue || r.venues.some((v) => v.id === venue)),
      ),
    [rows, q, venue],
  );

  const pill = (active: boolean) =>
    `inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm transition ${active ? 'bg-ink text-paper' : 'bg-paper-2 hover:bg-paper-3'}`;

  return (
    <div>
      <div className="flex flex-col items-center gap-4">
        <label className="relative block w-full max-w-md">
          <span className="sr-only">Search by ticker or company</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-graphite" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search NVDA, Tesla, S&P"
            className="w-full rounded-[14px] border border-rule bg-paper-3 py-2.5 pl-9 pr-3 transition focus:border-net/60 focus:outline-none"
          />
        </label>
        <div className="flex flex-wrap justify-center gap-2" role="group" aria-label="Filter by network">
          <button type="button" onClick={() => setVenue(null)} aria-pressed={venue === null} className={pill(venue === null)}>
            All
          </button>
          {ORDER_VENUES.map((id) => (
            <button key={id} type="button" onClick={() => setVenue(venue === id ? null : id)} aria-pressed={venue === id} className={pill(venue === id)}>
              <ChainLogo id={id} className="size-5" />
              {ORDER_VENUE_LABELS[id]}
            </button>
          ))}
        </div>
        <p className="text-sm text-graphite" aria-live="polite">
          {shown.length} stocks
        </p>
      </div>
      <ul className="mt-4 grid gap-3 lg:grid-cols-2">
        {shown.map((r) => (
          <StockRowCard key={r.ticker} stock={r} venue={venue} />
        ))}
      </ul>
      {shown.length === 0 && (
        <p className="mt-6 rounded-[14px] bg-paper-2 p-4 text-center text-sm">Nothing matches that search. Clear the filter to see all stocks.</p>
      )}
    </div>
  );
}
