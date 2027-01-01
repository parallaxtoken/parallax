'use client';

import { FLAGSHIP_STOCK_TICKERS } from '@parallax/registry';
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { TickerIcon } from './TickerIcon';
import { usd } from '@/lib/format';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(useGSAP, ScrollTrigger);
}

export interface ShelfRowData {
  ticker: string;
  company: string | null;
  icon: string | null;
  concepts: string[];
  issuers: string[];
  deepestPoolUsd: number | null;
  live: null | { bestSymbol: string | null; bestShares: string | null; usdPerShare: string | null; unreadable: boolean };
  core: boolean;
}

const CHIP: Record<string, string> = { BSTOCKS: 'bg-unit', ONDO: 'bg-session', XSTOCKS: 'bg-gross', ROBINHOOD: 'bg-net' };
const NAME: Record<string, string> = { BSTOCKS: 'bStocks', ONDO: 'Ondo', XSTOCKS: 'xStocks', ROBINHOOD: 'Robinhood Chain (4663)' };

export function ShelfBrowser({ rows, concepts }: { rows: ShelfRowData[]; concepts: string[] }) {
  const [q, setQ] = useState('');
  const [tag, setTag] = useState<string | null>(null);
  const scopeRef = useRef<HTMLDivElement>(null);

  const shown = useMemo(
    () =>
      rows.filter((r) => {
        const hay = `${r.ticker} ${r.company ?? ''}`.toLowerCase();
        return hay.includes(q.trim().toLowerCase()) && (!tag || r.concepts.includes(tag));
      }),
    [rows, q, tag],
  );

  useGSAP(
    () => {
      const scope = scopeRef.current;
      if (!scope) return;

      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const items = scope.querySelectorAll('[data-shelf-row]');
        if (!items.length) return;

        gsap.set(items, { opacity: 0, y: 16 });
        ScrollTrigger.batch(items, {
          interval: 0.06,
          batchMax: 10,
          start: 'top 92%',
          once: true,
          onEnter: (batch) => {
            gsap.to(batch, {
              opacity: 1,
              y: 0,
              duration: 0.48,
              stagger: 0.04,
              ease: 'power3.out',
              overwrite: true,
              clearProps: 'transform,opacity',
            });
          },
        });
        ScrollTrigger.refresh();
      });
    },
    { scope: scopeRef, dependencies: [tag], revertOnUpdate: true },
  );

  return (
    <div ref={scopeRef}>
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative block w-full max-w-sm">
          <span className="sr-only">Search by ticker or company</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-graphite" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search NVDA, Tesla, S&P" className="w-full rounded-[14px] border border-rule bg-paper-3 py-2.5 pl-9 pr-3 transition focus:border-net/60 focus:outline-none" />
        </label>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by theme">
          <button onClick={() => setTag(null)} aria-pressed={tag === null} className={`rounded-full px-3 py-1.5 text-sm transition ${tag === null ? 'bg-ink text-paper' : 'bg-paper-2 hover:bg-paper-3'}`}>All</button>
          {concepts.map((c) => (
            <button key={c} onClick={() => setTag(tag === c ? null : c)} aria-pressed={tag === c} className={`rounded-full px-3 py-1.5 text-sm transition ${tag === c ? 'bg-ink text-paper' : 'bg-paper-2 hover:bg-paper-3'}`}>{c}</button>
          ))}
        </div>
      </div>
      <p className="mt-3 text-sm text-graphite" aria-live="polite">{shown.length} stocks</p>
      <ul className="mt-4 grid gap-3">
        {shown.map((r) => (
          <li key={r.ticker} data-shelf-row>
            <Link href={`/app/t/${r.ticker}`} className="group grid grid-cols-[auto_1fr_auto] items-center gap-4 rounded-[var(--radius-card)] border border-rule bg-paper-3 p-4 transition duration-200 hover:-translate-y-0.5 hover:border-net/50 hover:shadow-[var(--shadow-lift)]">
              <TickerIcon src={r.icon} ticker={r.ticker} />
              <span className="min-w-0">
                <span className="flex items-center gap-2 font-display text-lg font-semibold">{r.ticker}
                  <span className="flex gap-1">{r.issuers.map((i) => <span key={i} title={NAME[i]} className={`size-2.5 rounded-[3px] ${CHIP[i]}`} />)}</span>
                </span>
              </span>
              <span className="flex items-center gap-3 text-right text-sm">
                {r.live?.usdPerShare ? (
                  <span className="num hidden font-mono text-xs text-graphite sm:inline">
                    {usd(r.live.usdPerShare)}
                  </span>
                ) : null}
                <span className="rounded-xl bg-net px-4 py-2 text-xs font-semibold text-white transition group-hover:scale-[1.03] group-hover:opacity-95">
                  {(FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(r.ticker) ? 'Buy' : 'View'}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="mt-6 rounded-[14px] bg-paper-2 p-4 text-sm">Nothing matches that search. Clear the filter to see all stocks.</p>}
    </div>
  );
}
