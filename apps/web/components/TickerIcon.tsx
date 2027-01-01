'use client';

import { useState } from 'react';

/** Tickers whose logo is drawn in white, so it needs a dark ground. */
const WHITE_LOGOS = new Set(
  `ANET APP AVAV AXON BA BB CEG CLSK ELF IREN JBL JOBY KSS LMT ON PR RBLX RGTI RUN SLS SMCI SMH SNAP UBER UNH V
  ZM`.split(/\s+/),
);

/** Company icon with a typographic fallback when the image host refuses or is slow. */
export function TickerIcon({ src, ticker, size = 44 }: { src: string | null; ticker: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <span aria-hidden style={{ width: size, height: size }} className="grid shrink-0 place-items-center rounded-full bg-paper-2 font-mono text-xs text-graphite">
        {ticker.slice(0, 3)}
      </span>
    );
  }
  // Binance's icons are already round badges; company logos are bare marks that need a ground and some room.
  const plain = !src.includes('/image-stock/');
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} style={{ width: size, height: size, padding: plain ? 0 : Math.round(size * 0.14) }} className={plain ? 'shrink-0 rounded-full object-cover' : `shrink-0 rounded-full object-contain ${WHITE_LOGOS.has(ticker) ? 'bg-[#16130E]' : 'bg-white'}`} />;
}
