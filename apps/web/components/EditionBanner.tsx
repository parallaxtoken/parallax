'use client';

import { useEffect, useState } from 'react';
import { hoursAgo } from '@/lib/format';

interface SessionPayload {
  session: string;
  referenceAgeSec: number;
  nextOpenUtc: string | null;
  degraded: { kind: string } | null;
}

const THEME_KEY = 'parallax_theme_v1';

/** Subtle market-session status line; respects manual light/dark theme toggle. */
export function EditionBanner() {
  const [s, setS] = useState<SessionPayload | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch('/api/session')
        .then((r) => r.json())
        .then((j) => alive && setS(j))
        .catch(() => undefined);
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(THEME_KEY);
      if (saved === 'day' || saved === 'night') {
        document.documentElement.dataset.edition = saved;
        return;
      }
    } catch {
      /* ignore */
    }
    const night = s ? !['REGULAR', 'PRE', 'POST'].includes(s.session) : false;
    document.documentElement.dataset.edition = night ? 'night' : 'day';
  }, [s]);

  if (!s) return <div className="mx-auto mt-3 h-4 w-[min(1180px,calc(100%-24px))]" aria-hidden />;
  const closed = !['REGULAR', 'PRE', 'POST', 'OVERNIGHT'].includes(s.session);
  const text = s.degraded
    ? null
    : s.session === 'CORPORATE_ACTION'
      ? 'Corporate action in progress.'
      : closed
        ? `US markets closed (${hoursAgo(s.referenceAgeSec)})`
        : s.session === 'OVERNIGHT'
          ? 'US overnight session'
          : `US markets open (${s.session.toLowerCase()})`;
  const swapsNote =
    s.session === 'OVERNIGHT' ? ' · Cross-chain swaps live' : closed && s.session !== 'CORPORATE_ACTION' ? ' · Cross-chain swaps live 24/7' : '';

  if (!text) return <div className="mx-auto mt-3 h-2 w-[min(1180px,calc(100%-24px))]" aria-hidden />;
  return (
    <p className="mx-auto mt-5 w-[min(1180px,calc(100%-24px))] px-2 text-center font-mono text-xs text-graphite" role="status">
      {text}
      {swapsNote && <span className="hidden sm:inline">{swapsNote}</span>}
    </p>
  );
}
