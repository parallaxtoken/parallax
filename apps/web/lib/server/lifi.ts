import 'server-only';

/** The price service's own limit, not a missing market. Without an API key LI.FI allows only 75 requests per window. */
export class PriceBusyError extends Error {
  constructor(seconds: number) {
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    super(`The price service is busy. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`);
  }
}

const CACHE_MS = 20_000;
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
let blockedUntil = 0;

async function request(url: string): Promise<unknown> {
  const now = Date.now();
  if (blockedUntil > now) throw new PriceBusyError((blockedUntil - now) / 1000);
  const key = process.env.LIFI_API_KEY;
  const res = await fetch(url, {
    headers: key ? { 'x-lifi-api-key': key } : {},
    signal: AbortSignal.timeout(12_000),
    cache: 'no-store',
  }).catch(() => null);
  if (res?.status === 429) {
    const seconds = Number(res.headers.get('retry-after')) || 60;
    blockedUntil = Date.now() + seconds * 1000;
    throw new PriceBusyError(seconds);
  }
  return res?.ok ? res.json() : null;
}

/** A LI.FI quote, or null when there is no route. `fresh` skips the short cache: use it for anything that will be signed. */
export async function lifiQuote<T>(params: Record<string, string>, fresh = false): Promise<T | null> {
  const url = `https://li.quest/v1/quote?${new URLSearchParams(params)}`;
  if (fresh) return (await request(url)) as T | null;
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > CACHE_MS) cache.delete(k);
  const hit = cache.get(url);
  if (hit) return (await hit.value) as T | null;
  const value = request(url);
  cache.set(url, { at: now, value });
  value.then((v) => v === null && cache.delete(url), () => cache.delete(url));
  return (await value) as T | null;
}
