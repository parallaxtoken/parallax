'use client';

import { useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';

if (typeof window !== 'undefined') {
  gsap.registerPlugin(useGSAP);
}
import { CrossChainBuyClient } from './CrossChainBuyClient';
import { ReverseStockSellClient } from './ReverseStockSellClient';
import { IssuerNetworks, type IssuerToken } from './IssuerNetworks';
import { FLAGSHIP_STOCK_TICKERS, type FlagshipStockTicker } from '@parallax/registry';

export function TradePanel({
  ticker,
  bnbTokens,
  robinhoodAddress,
}: {
  ticker: string;
  bnbTokens: IssuerToken[];
  robinhoodAddress: string | null;
}) {
  const [panelTab, setPanelTab] = useState<'buy' | 'sell'>('buy');
  const isFlagship = (FLAGSHIP_STOCK_TICKERS as readonly string[]).includes(ticker.toUpperCase());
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
    { scope: panelBodyRef, dependencies: [panelTab] },
  );

  return (
    <section
      aria-labelledby="trade"
      className="rounded-[var(--radius-card)] border border-rule bg-paper-3 p-5 shadow-[var(--shadow-lift)]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-rule pb-3">
        <h2 id="trade" className="font-display text-xl font-semibold text-ink">
          {panelTab === 'buy' ? `Buy ${ticker}` : `Sell ${ticker}`}
        </h2>
        {isFlagship && (
          <div className="inline-flex rounded-full border border-rule bg-paper p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setPanelTab('buy')}
              className={`rounded-full px-3 py-0.5 transition ${
                panelTab === 'buy' ? 'bg-net text-white' : 'text-graphite hover:text-ink'
              }`}
            >
              Buy
            </button>
            <button
              type="button"
              onClick={() => setPanelTab('sell')}
              className={`rounded-full px-3 py-0.5 transition ${
                panelTab === 'sell' ? 'bg-net text-white' : 'text-graphite hover:text-ink'
              }`}
            >
              Sell
            </button>
          </div>
        )}
      </div>

      <div ref={panelBodyRef}>
        {!isFlagship ? (
          <IssuerNetworks ticker={ticker} bnbTokens={bnbTokens} robinhoodAddress={robinhoodAddress} />
        ) : panelTab === 'buy' ? (
          <CrossChainBuyClient embeddedTicker={ticker} />
        ) : (
          <ReverseStockSellClient ticker={ticker.toUpperCase() as FlagshipStockTicker} compact />
        )}
      </div>
    </section>
  );
}
