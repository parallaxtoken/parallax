'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { TickerIcon } from './TickerIcon';
import type { VenueListing } from '@/lib/server/venuePrices';

export interface ShelfRowData {
  ticker: string;
  name: string;
  icon: string | null;
  venues: VenueListing[];
}

const ISSUERS: Array<{ id: VenueListing['id']; label: string; chip: string }> = [
  { id: 'base', label: 'Base', chip: 'bg-[#0052FF]' },
  { id: 'BSTOCKS', label: 'bStocks', chip: 'bg-unit' },
  { id: 'ONDO', label: 'Ondo', chip: 'bg-session' },
  { id: 'XSTOCKS', label: 'xStocks', chip: 'bg-gross' },
  { id: 'robinhood', label: 'Robinhood', chip: 'bg-net' },
];

const price = (value: number | null) => (value === null ? '–' : `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

export function ShelfBrowser({ rows }: { rows: ShelfRowData[] }) {
  const [q, setQ] = useState('');
  const [issuer, setIssuer] = useState<VenueListing['id'] | null>(null);

  const shown = useMemo(
    () =>
      rows.filter(
        (r) =>
          `${r.ticker} ${r.name}`.toLowerCase().includes(q.trim().toLowerCase()) &&
          (!issuer || r.venues.some((v) => v.id === issuer)),
      ),
    [rows, q, issuer],
  );

  const pill = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm transition ${active ? 'bg-ink text-paper' : 'bg-paper-2 hover:bg-paper-3'}`;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative block w-full max-w-sm">
          <span className="sr-only">Search by ticker or company</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-graphite" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search NVDA, Tesla, S&P" className="w-full rounded-[14px] border border-rule bg-paper-3 py-2.5 pl-9 pr-3 transition focus:border-net/60 focus:outline-none" />
        </label>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by issuer">
          <button type="button" onClick={() => setIssuer(null)} aria-pressed={issuer === null} className={pill(issuer === null)}>All</button>
          {ISSUERS.map((i) => (
            <button key={i.id} type="button" onClick={() => setIssuer(issuer === i.id ? null : i.id)} aria-pressed={issuer === i.id} className={pill(issuer === i.id)}>
              <span className={`size-2.5 rounded-[3px] ${i.chip}`} aria-hidden />
              {i.label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-3 text-sm text-graphite" aria-live="polite">{shown.length} stocks</p>
      <ul className="mt-4 grid gap-3">
        {shown.map((r) => {
          const venues = r.venues.filter((v) => (issuer ? v.id === issuer : v.id !== 'solana'));
          const href = `/app/t/${r.ticker}${issuer ? `?venue=${issuer}` : ''}`;
          return (
            <li key={r.ticker} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-2 rounded-[var(--radius-card)] border border-rule bg-paper-3 p-4 transition hover:border-net/50">
              <TickerIcon src={r.icon} ticker={r.ticker} />
              <span className="min-w-0">
                <Link href={href} className="font-display text-lg font-semibold hover:text-net">{r.ticker}</Link>
                <span className="mt-1 flex flex-wrap gap-1.5">
                  {venues.map((v) => (
                    <Link key={v.id} href={`/app/t/${r.ticker}?venue=${v.id}`} className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-paper px-2 py-1 text-xs text-graphite hover:border-net">
                      <span className={`size-2 rounded-[2px] ${ISSUERS.find((i) => i.id === v.id)?.chip ?? 'bg-rule'}`} aria-hidden />
                      {v.label}
                      <span className="num font-mono text-ink">{price(v.priceUsd)}</span>
                    </Link>
                  ))}
                </span>
              </span>
              <Link href={href} aria-label={`Buy ${r.ticker}`} className="rounded-xl bg-net px-4 py-2 text-xs font-semibold text-white hover:opacity-90">
                Buy
              </Link>
            </li>
          );
        })}
      </ul>
      {shown.length === 0 && <p className="mt-6 rounded-[14px] bg-paper-2 p-4 text-sm">Nothing matches that search. Clear the filter to see all stocks.</p>}
    </div>
  );
}
