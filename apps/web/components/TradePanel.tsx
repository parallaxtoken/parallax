'use client';

import { useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import type { OrderVenue } from '@parallax/registry';
import type { VenueListing } from '@/lib/server/venueListings';
import { CrossChainBuyClient } from './CrossChainBuyClient';
import { ReverseStockSellClient } from './ReverseStockSellClient';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(useGSAP);
}

const SIDES = ['buy', 'sell'] as const;

export function TradePanel({ ticker, venues }: { ticker: string; venues: VenueListing[] }) {
  const params = useSearchParams();
  // Links name the network as ?venue=robinhood; older ones used ?chain=.
  const wanted = (params.get('venue') ?? params.get('chain'))?.toLowerCase();
  const [venueId, setVenueId] = useState<OrderVenue>(() => (venues.find((v) => v.id === wanted) ?? venues[0]!).id);
  const [side, setSide] = useState<(typeof SIDES)[number]>(params.get('side') === 'sell' ? 'sell' : 'buy');
  const panelBodyRef = useRef<HTMLDivElement>(null);
  const hasMountedRef = useRef(false);

  useGSAP(
    () => {
      if (!hasMountedRef.current) {
        hasMountedRef.current = true;
        return;
      }
      if (!panelBodyRef.current) return;
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.fromTo(
          panelBodyRef.current,
          { opacity: 0, y: 8 },
          { opacity: 1, y: 0, duration: 0.28, ease: 'power2.out', clearProps: 'transform,opacity' },
        );
      });
    },
    { scope: panelBodyRef, dependencies: [side] },
  );

  const venue = venues.find((v) => v.id === venueId)!;
  const shared = { ticker, venues, venue, onVenueChange: setVenueId };

  return (
    <section
      aria-labelledby="trade"
      className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-4 shadow-[var(--shadow-lift)]"
    >
      <h2 id="trade" className="sr-only">
        {side === 'buy' ? 'Buy' : 'Sell'} {ticker}
      </h2>
      <div className="grid grid-cols-2 rounded-full border border-rule bg-paper p-1 text-sm font-semibold">
        {SIDES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={side === s}
            onClick={() => setSide(s)}
            className={`rounded-full py-1.5 transition ${side === s ? 'bg-net text-white' : 'text-graphite hover:text-ink'}`}
          >
            {s === 'buy' ? 'Buy' : 'Sell'}
          </button>
        ))}
      </div>

      <div ref={panelBodyRef}>
        {side === 'sell' ? <ReverseStockSellClient {...shared} /> : <CrossChainBuyClient {...shared} />}
      </div>
    </section>
  );
}
