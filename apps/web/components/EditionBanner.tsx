'use client';

import { useEffect, useState } from 'react';

interface SessionPayload {
  session: string;
  referenceAgeSec: number;
  nextOpenUtc: string | null;
  degraded: { kind: string } | null;
}

const THEME_KEY = 'parallax_theme_v1';

/** Keeps the day/night theme in step with the market session. Renders nothing. */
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

  return null;
}
